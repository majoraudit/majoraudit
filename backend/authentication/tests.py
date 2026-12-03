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

    @patch('authentication.signals.requests.post')
    def test_enrichment_preserves_saved_names(self, post):
        from authentication.signals import update_user_from_yalies

        self.user.first_name = 'Chosen'
        self.user.last_name = 'Name'
        self.user.save()
        for profile in (
            {'first_name': 'Directory', 'last_name': 'Name'},
            {'first_name': None, 'last_name': ''},
            {},
        ):
            with self.subTest(profile=profile):
                post.return_value.json.return_value = [profile]
                update_user_from_yalies(sender=None, user=self.user)
                self.user.refresh_from_db()
                self.assertEqual(self.user.first_name, 'Chosen')
                self.assertEqual(self.user.last_name, 'Name')

    @patch('authentication.signals.requests.post')
    def test_enrichment_fills_only_missing_names(self, post):
        from authentication.signals import update_user_from_yalies

        self.user.first_name = 'Chosen'
        self.user.save()
        post.return_value.json.return_value = [{
            'first_name': 'Directory', 'last_name': 'Smith',
        }]
        update_user_from_yalies(sender=None, user=self.user)
        self.user.refresh_from_db()
        self.assertEqual(self.user.first_name, 'Chosen')
        self.assertEqual(self.user.last_name, 'Smith')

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
        }
        self.assertEqual(set(response.data.keys()), expected_fields)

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
            'id': 'anotheruser',
        }, format='json', secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, 'alice@example.com')
        self.assertEqual(self.user.username, 'testuser')

    def test_names_can_be_saved_and_edited_across_sessions(self):
        self.user.first_name = ''
        self.user.last_name = ''
        self.user.save()
        for names in (
            {'first_name': 'Alice', 'last_name': 'Smith'},
            {'first_name': 'Updated', 'last_name': 'Surname'},
        ):
            with self.subTest(names=names):
                self.client.force_login(self.user)
                response = self.client.patch(self.url, names, format='json', secure=True)
                self.assertEqual(response.status_code, status.HTTP_200_OK)
                self.user.refresh_from_db()
                for field, value in names.items():
                    self.assertEqual(response.data[field], value)
                    self.assertEqual(getattr(self.user, field), value)
                self.client.logout()
                self.client.force_login(self.user)
                response = self.client.get(self.url, secure=True)
                for field, value in names.items():
                    self.assertEqual(response.data[field], value)

    def test_patch_one_name_preserves_the_other(self):
        self.client.force_login(self.user)
        response = self.client.patch(self.url, {'first_name': 'Updated'},
                                     format='json', secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertEqual(self.user.first_name, 'Updated')
        self.assertEqual(self.user.last_name, 'Smith')

    def test_names_cannot_exceed_model_length(self):
        self.client.force_login(self.user)
        for field in ('first_name', 'last_name'):
            with self.subTest(field=field):
                response = self.client.patch(self.url, {field: 'x' * 151},
                                             format='json', secure=True)
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertIn(field, response.data)

    def test_put_not_allowed(self):
        self.client.force_login(user=self.user)
        response = self.client.put(self.url, {
            'class_year': 2027,
            'intended_language_code': 'FR',
            'language_requirement': 'L3',
        }, format='json', secure=True)
        self.assertEqual(response.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
