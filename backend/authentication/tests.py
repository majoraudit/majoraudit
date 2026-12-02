from unittest.mock import Mock, patch
import requests

from django.test import TestCase, override_settings
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase
from django.contrib.auth import get_user_model

User = get_user_model()


@override_settings(
    YALIES_URL='https://api.yalies.example/v2/',
    YALIES_API_KEY='test-key',
)
class YaliesSignalTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='testuser')

    @patch('authentication.signals.requests.post')
    def test_empty_result_does_not_interrupt_login(self, post):
        response = Mock()
        response.json.return_value = []
        post.return_value = response

        from authentication.signals import update_user_from_yalies
        update_user_from_yalies(sender=None, user=self.user)

        self.user.refresh_from_db()
        self.assertEqual(self.user.first_name, '')
        self.assertEqual(self.user.last_name, '')
        self.assertEqual(self.user.email, '')

    @patch('authentication.signals.requests.post')
    def test_valid_result_updates_profile(self, post):
        response = Mock()
        response.json.return_value = [{
            'first_name': 'Alice',
            'last_name': 'Smith',
            'email': 'alice@example.com',
        }]
        post.return_value = response

        from authentication.signals import update_user_from_yalies
        update_user_from_yalies(sender=None, user=self.user)

        self.user.refresh_from_db()
        self.assertEqual(self.user.first_name, 'Alice')
        self.assertEqual(self.user.last_name, 'Smith')
        self.assertEqual(self.user.email, 'alice@example.com')

    @override_settings(YALIES_API_KEY='')
    @patch('authentication.signals.requests.post')
    def test_missing_configuration_skips_request(self, post):
        from authentication.signals import update_user_from_yalies
        update_user_from_yalies(sender=None, user=self.user)

        post.assert_not_called()

    @patch('authentication.signals.requests.post')
    def test_enrichment_failures_preserve_existing_profile(self, post):
        from authentication.signals import update_user_from_yalies

        self.user.first_name = 'Existing'
        self.user.save(update_fields=['first_name'])
        for payload in ([], {}, [None]):
            with self.subTest(payload=payload):
                post.return_value.json.return_value = payload
                update_user_from_yalies(sender=None, user=self.user)
                self.user.refresh_from_db()
                self.assertEqual(self.user.first_name, 'Existing')
        for error in (requests.Timeout('timeout'), ValueError('invalid JSON')):
            with self.subTest(error=type(error).__name__):
                post.side_effect = error
                update_user_from_yalies(sender=None, user=self.user)
                self.user.refresh_from_db()
                self.assertEqual(self.user.first_name, 'Existing')


class ProfileTests(APITestCase):
    """Test the GET/PATCH profile endpoint at /api/auth/profile/."""

    def setUp(self):
        self.user = User.objects.create_user(
            username='testuser',
            password='testpass123',
            first_name='Alice',
            last_name='Smith',
            email='alice@example.com',
        )
        self.url = reverse('profile')

    def test_unauthenticated_cannot_get_profile(self):
        response = self.client.get(self.url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_user_can_get_profile(self):
        self.client.force_login(user=self.user)
        response = self.client.get(self.url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['id'], 'testuser')
        self.assertEqual(response.data['first_name'], 'Alice')
        self.assertEqual(response.data['last_name'], 'Smith')
        self.assertEqual(response.data['email'], 'alice@example.com')

    def test_profile_contains_all_expected_fields(self):
        self.client.force_login(user=self.user)
        response = self.client.get(self.url, secure=True)
        expected_fields = {
            'id', 'email', 'first_name', 'last_name',
            'class_year', 'intended_language_code', 'language_requirement',
            'avatar_url',
        }
        self.assertEqual(set(response.data.keys()), expected_fields)

    @override_settings(DEBUG=True, YALEMOJI_API_KEY='')
    @patch('authentication.serializers.requests.get')
    def test_development_returns_mock_avatar_without_lookup(self, get):
        self.client.force_authenticate(user=self.user)
        response = self.client.get(self.url, secure=True)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.data['avatar_url'],
            'https://www.yalemoji.com/assets/default-avatar.png?v=2',
        )
        get.assert_not_called()

    @override_settings(DEBUG=False, YALEMOJI_API_KEY='')
    @patch('authentication.serializers.requests.get')
    def test_avatar_without_api_key_skips_lookup(self, get):
        self.client.force_authenticate(user=self.user)
        response = self.client.get(self.url, secure=True)
        self.assertIsNone(response.data['avatar_url'])
        get.assert_not_called()

    @override_settings(YALEMOJI_API_KEY='server-only-key')
    @patch('authentication.serializers.requests.get')
    def test_profile_resolves_avatar_using_cas_netid(self, get):
        get.return_value.status_code = 200
        get.return_value.json.return_value = {
            'version': 2,
            'png_url': 'https://storage.googleapis.com/avatars/opaque/2/avatar.png',
        }
        self.client.force_authenticate(user=self.user)
        response = self.client.get(self.url, secure=True)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['avatar_url'], get.return_value.json.return_value['png_url'])
        get.assert_called_once_with(
            'https://www.yalemoji.com/api/v1/users/testuser/avatar',
            headers={'Authorization': 'Bearer server-only-key'},
            timeout=3,
        )
        self.assertNotIn('server-only-key', response.content.decode())

    @override_settings(YALEMOJI_API_KEY='server-only-key')
    @patch('authentication.serializers.requests.get')
    def test_avatar_failures_preserve_profile(self, get):
        self.client.force_authenticate(user=self.user)
        for status_code in (401, 404, 429, 503):
            with self.subTest(status_code=status_code):
                get.return_value = Mock(status_code=status_code)
                get.return_value.raise_for_status.side_effect = requests.HTTPError()
                response = self.client.get(self.url, secure=True)
                self.assertEqual(response.status_code, 200)
                self.assertIsNone(response.data['avatar_url'])
                if status_code == 404:
                    get.return_value.json.assert_not_called()

        for payload in (None, [], {}, {'png_url': 'javascript:alert(1)'}, {'png_url': 'http://example.com/a.png'}):
            with self.subTest(payload=payload):
                get.return_value = Mock(status_code=200)
                get.return_value.json.return_value = payload
                response = self.client.get(self.url, secure=True)
                self.assertEqual(response.status_code, 200)
                self.assertIsNone(response.data['avatar_url'])

        for error in (requests.Timeout(), ValueError('invalid JSON')):
            with self.subTest(error=type(error).__name__):
                get.side_effect = error
                response = self.client.get(self.url, secure=True)
                self.assertEqual(response.status_code, 200)
                self.assertIsNone(response.data['avatar_url'])

    def test_user_can_patch_class_year(self):
        self.client.force_login(user=self.user)
        response = self.client.patch(
            self.url, {'class_year': 2027}, format='json', secure=True,
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['class_year'], 2027)
        self.user.refresh_from_db()
        self.assertEqual(self.user.class_year, 2027)

    def test_user_can_patch_language_fields(self):
        self.client.force_login(user=self.user)
        response = self.client.patch(self.url, {
            'intended_language_code': 'CHNS',
            'language_requirement': 'L4',
        }, format='json', secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertEqual(self.user.intended_language_code, 'CHNS')
        self.assertEqual(self.user.language_requirement, 'L4')

    def test_user_cannot_patch_read_only_fields(self):
        self.client.force_login(user=self.user)
        response = self.client.patch(self.url, {
            'email': 'hacker@evil.com',
            'first_name': 'Hacked',
            'last_name': 'Name',
        }, format='json', secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, 'alice@example.com')
        self.assertEqual(self.user.first_name, 'Alice')
        self.assertEqual(self.user.last_name, 'Smith')

    def test_put_not_allowed(self):
        self.client.force_login(user=self.user)
        response = self.client.put(self.url, {
            'class_year': 2027,
            'intended_language_code': 'FR',
            'language_requirement': 'L3',
        }, format='json', secure=True)
        self.assertEqual(response.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
