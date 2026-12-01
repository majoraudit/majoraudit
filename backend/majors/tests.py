from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework.test import APITestCase

from worksheets.models import UserWorksheet, WorksheetMajor


class MajorAPITests(APITestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username='alice')
        self.client.force_login(self.user)

    def test_catalog_lists_computer_science(self):
        response = self.client.get(reverse('major-list'), secure=True)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['api_version'], '2')
        self.assertIn('computer_science', [major['id'] for major in response.json()['majors']])

    def test_program_returns_compiled_requirements(self):
        response = self.client.get(
            reverse('program-detail', args=['computer_science', 'ba']), secure=True,
        )
        self.assertEqual(response.status_code, 200, response.content)
        program = response.json()['program']
        self.assertEqual(program['program_id'], 'ba')
        self.assertTrue(program['requirements'])

    def test_missing_program_returns_not_found(self):
        response = self.client.get(
            reverse('program-detail', args=['computer_science', 'missing']), secure=True,
        )
        self.assertEqual(response.status_code, 404, response.content)
        self.assertEqual(response.json()['code'], 'program_not_found')

    def test_audit_checks_worksheet_ownership(self):
        other_user = get_user_model().objects.create_user(username='bob')
        worksheet = UserWorksheet.objects.create(user=other_user, name='Private')
        major = WorksheetMajor.objects.create(
            worksheet=worksheet, major_id='computer_science', program_id='ba',
        )
        response = self.client.post(
            reverse('ws-major-audit', args=[worksheet.pk, major.pk]), secure=True,
        )
        self.assertEqual(response.status_code, 404, response.content)
