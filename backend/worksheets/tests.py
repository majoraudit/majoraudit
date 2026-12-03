from django.test import TestCase
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase
from django.contrib.auth import get_user_model
from .models import UserWorksheet, UserWorksheetSemester, UserWorksheetClass, WorksheetMajor
from courses.models import Course

# Create your tests here.

User = get_user_model()


class WorksheetPermissionTests(APITestCase):
    """Test permissions for UserWorksheet endpoints."""

    def setUp(self):
        self.user1 = User.objects.create_user(
            username='user1', password='testpass123'
        )
        self.user2 = User.objects.create_user(
            username='user2', password='testpass123'
        )
        self.user1_worksheet = UserWorksheet.objects.create(
            user=self.user1, name='User1 Worksheet'
        )
        self.user2_worksheet = UserWorksheet.objects.create(
            user=self.user2, name='User2 Worksheet'
        )

    def test_unauthenticated_cannot_list_worksheets(self):
        url = reverse('worksheet-list')
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_unauthenticated_cannot_create_worksheet(self):
        url = reverse('worksheet-list')
        response = self.client.post(url, {'name': 'New Worksheet'}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_user_can_list_own_worksheets(self):
        self.client.force_login(user=self.user1)
        url = reverse('worksheet-list')
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]['name'], 'User1 Worksheet')

    def test_user_cannot_see_other_users_worksheets_in_list(self):
        self.client.force_login(user=self.user1)
        url = reverse('worksheet-list')
        response = self.client.get(url, secure=True)
        worksheet_names = [w['name'] for w in response.data]
        self.assertNotIn('User2 Worksheet', worksheet_names)

    def test_user_can_create_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('worksheet-list')
        response = self.client.post(url, {'name': 'My New Worksheet'}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertTrue(
            UserWorksheet.objects.filter(
                user=self.user1, name='My New Worksheet'
            ).exists()
        )

    def test_user_can_retrieve_own_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('worksheet-detail', kwargs={'pk': self.user1_worksheet.pk})
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['name'], 'User1 Worksheet')

    def test_user_cannot_retrieve_other_users_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('worksheet-detail', kwargs={'pk': self.user2_worksheet.pk})
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_user_can_update_own_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('worksheet-detail', kwargs={'pk': self.user1_worksheet.pk})
        response = self.client.patch(url, {'name': 'Updated Name'}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.user1_worksheet.refresh_from_db()
        self.assertEqual(self.user1_worksheet.name, 'Updated Name')

    def test_user_cannot_update_other_users_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('worksheet-detail', kwargs={'pk': self.user2_worksheet.pk})
        response = self.client.patch(url, {'name': 'Hacked Name'}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.user2_worksheet.refresh_from_db()
        self.assertEqual(self.user2_worksheet.name, 'User2 Worksheet')

    def test_user_can_delete_own_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('worksheet-detail', kwargs={'pk': self.user1_worksheet.pk})
        response = self.client.delete(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(
            UserWorksheet.objects.filter(pk=self.user1_worksheet.pk).exists()
        )

    def test_user_cannot_delete_other_users_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('worksheet-detail', kwargs={'pk': self.user2_worksheet.pk})
        response = self.client.delete(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertTrue(
            UserWorksheet.objects.filter(pk=self.user2_worksheet.pk).exists()
        )


class SemesterPermissionTests(APITestCase):
    """Test permissions for UserWorksheetSemester endpoints."""

    def setUp(self):
        self.user1 = User.objects.create_user(
            username='user1', password='testpass123'
        )
        self.user2 = User.objects.create_user(
            username='user2', password='testpass123'
        )
        self.user1_worksheet = UserWorksheet.objects.create(
            user=self.user1, name='User1 Worksheet'
        )
        self.user2_worksheet = UserWorksheet.objects.create(
            user=self.user2, name='User2 Worksheet'
        )
        self.user1_semester = UserWorksheetSemester.objects.create(
            worksheet=self.user1_worksheet, year=2024, season='FA'
        )
        self.user2_semester = UserWorksheetSemester.objects.create(
            worksheet=self.user2_worksheet, year=2024, season='SP'
        )

    def test_unauthenticated_cannot_list_semesters(self):
        url = reverse('semester-list', kwargs={'worksheet_pk': self.user1_worksheet.pk})
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_user_can_list_semesters_in_own_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-list', kwargs={'worksheet_pk': self.user1_worksheet.pk})
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]['year'], 2024)

    def test_user_cannot_list_semesters_in_other_users_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-list', kwargs={'worksheet_pk': self.user2_worksheet.pk})
        response = self.client.get(url, secure=True)
        # Should return empty list since queryset filters by user
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 0)

    def test_user_can_create_semester_in_own_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-list', kwargs={'worksheet_pk': self.user1_worksheet.pk})
        response = self.client.post(url, {'year': 2025, 'season': 'SP'}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertTrue(
            UserWorksheetSemester.objects.filter(
                worksheet=self.user1_worksheet, year=2025, season='SP'
            ).exists()
        )

    def test_duplicate_semester_in_same_worksheet_is_rejected(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-list', kwargs={'worksheet_pk': self.user1_worksheet.pk})
        response = self.client.post(url, {'year': 2024, 'season': 'FA'}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn(
            "already exists in this worksheet",
            response.data['non_field_errors'][0],
        )
        self.assertEqual(
            UserWorksheetSemester.objects.filter(
                worksheet=self.user1_worksheet, year=2024, season='FA'
            ).count(),
            1,
        )

    def test_same_semester_allowed_in_different_worksheet(self):
        other_worksheet = UserWorksheet.objects.create(
            user=self.user1, name='User1 Second Worksheet'
        )
        self.client.force_login(user=self.user1)
        url = reverse('semester-list', kwargs={'worksheet_pk': other_worksheet.pk})
        response = self.client.post(url, {'year': 2024, 'season': 'FA'}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)

    def test_update_semester_into_duplicate_is_rejected(self):
        UserWorksheetSemester.objects.create(
            worksheet=self.user1_worksheet, year=2025, season='SP'
        )
        self.client.force_login(user=self.user1)
        url = reverse('semester-detail', kwargs={
            'worksheet_pk': self.user1_worksheet.pk, 'pk': self.user1_semester.pk
        })
        response = self.client.patch(url, {'year': 2025, 'season': 'SP'}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_update_semester_keeping_same_term_is_allowed(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-detail', kwargs={
            'worksheet_pk': self.user1_worksheet.pk, 'pk': self.user1_semester.pk
        })
        response = self.client.patch(url, {'title': 'Renamed'}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)

    def test_user_cannot_create_semester_in_other_users_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-list', kwargs={'worksheet_pk': self.user2_worksheet.pk})
        response = self.client.post(url, {'year': 2025, 'season': 'SP'}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertFalse(
            UserWorksheetSemester.objects.filter(
                worksheet=self.user2_worksheet, year=2025, season='SP'
            ).exists()
        )

    def test_user_can_retrieve_own_semester(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-detail', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'pk': self.user1_semester.pk
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['year'], 2024)

    def test_user_cannot_retrieve_other_users_semester(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-detail', kwargs={
            'worksheet_pk': self.user2_worksheet.pk,
            'pk': self.user2_semester.pk
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_user_cannot_retrieve_semester_via_wrong_worksheet(self):
        """User1 tries to access their own semester but through user2's worksheet URL."""
        self.client.force_login(user=self.user1)
        url = reverse('semester-detail', kwargs={
            'worksheet_pk': self.user2_worksheet.pk,
            'pk': self.user1_semester.pk
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_user_can_update_own_semester(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-detail', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'pk': self.user1_semester.pk
        })
        response = self.client.patch(url, {'year': 2026}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.user1_semester.refresh_from_db()
        self.assertEqual(self.user1_semester.year, 2026)

    def test_user_cannot_update_other_users_semester(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-detail', kwargs={
            'worksheet_pk': self.user2_worksheet.pk,
            'pk': self.user2_semester.pk
        })
        response = self.client.patch(url, {'year': 2026}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.user2_semester.refresh_from_db()
        self.assertEqual(self.user2_semester.year, 2024)

    def test_user_can_delete_own_semester(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-detail', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'pk': self.user1_semester.pk
        })
        response = self.client.delete(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(
            UserWorksheetSemester.objects.filter(pk=self.user1_semester.pk).exists()
        )

    def test_user_cannot_delete_other_users_semester(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-detail', kwargs={
            'worksheet_pk': self.user2_worksheet.pk,
            'pk': self.user2_semester.pk
        })
        response = self.client.delete(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertTrue(
            UserWorksheetSemester.objects.filter(pk=self.user2_semester.pk).exists()
        )


class ClassPermissionTests(APITestCase):
    """Test permissions for UserWorksheetClass endpoints."""

    def setUp(self):
        self.user1 = User.objects.create_user(
            username='user1', password='testpass123'
        )
        self.user2 = User.objects.create_user(
            username='user2', password='testpass123'
        )
        self.user1_worksheet = UserWorksheet.objects.create(
            user=self.user1, name='User1 Worksheet'
        )
        self.user2_worksheet = UserWorksheet.objects.create(
            user=self.user2, name='User2 Worksheet'
        )
        self.user1_semester = UserWorksheetSemester.objects.create(
            worksheet=self.user1_worksheet, year=2024, season='FA'
        )
        self.user2_semester = UserWorksheetSemester.objects.create(
            worksheet=self.user2_worksheet, year=2024, season='SP'
        )
        # Create a course for testing
        self.course = Course.objects.create(
            external_id=12345,
            title='Test Course',
            description='A test course',
            credits=1.0
        )
        self.user1_class = UserWorksheetClass.objects.create(
            worksheet_semester=self.user1_semester,
            course=self.course,
            creditdf=False
        )
        self.user2_class = UserWorksheetClass.objects.create(
            worksheet_semester=self.user2_semester,
            course=self.course,
            creditdf=False
        )

    def test_unauthenticated_cannot_list_classes(self):
        url = reverse('semester-class-list', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'semester_pk': self.user1_semester.pk
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_user_can_list_classes_in_own_semester(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-class-list', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'semester_pk': self.user1_semester.pk
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)

    def test_user_cannot_list_classes_in_other_users_semester(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-class-list', kwargs={
            'worksheet_pk': self.user2_worksheet.pk,
            'semester_pk': self.user2_semester.pk
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 0)

    def test_user_can_create_class_in_own_semester(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-class-list', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'semester_pk': self.user1_semester.pk
        })
        response = self.client.post(url, {
            'course': self.course.external_id,
            'creditdf': True
        }, secure=True)
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)

    def test_user_cannot_create_class_in_other_users_semester(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-class-list', kwargs={
            'worksheet_pk': self.user2_worksheet.pk,
            'semester_pk': self.user2_semester.pk
        })
        response = self.client.post(url, {
            'course': self.course.external_id,
            'creditdf': True
        }, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_user_can_retrieve_own_class(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-class-detail', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'semester_pk': self.user1_semester.pk,
            'pk': self.user1_class.pk
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)

    def test_user_cannot_retrieve_other_users_class(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-class-detail', kwargs={
            'worksheet_pk': self.user2_worksheet.pk,
            'semester_pk': self.user2_semester.pk,
            'pk': self.user2_class.pk
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_user_can_update_own_class(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-class-detail', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'semester_pk': self.user1_semester.pk,
            'pk': self.user1_class.pk
        })
        response = self.client.patch(url, {'creditdf': True}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.user1_class.refresh_from_db()
        self.assertTrue(self.user1_class.creditdf)

    def test_user_cannot_update_other_users_class(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-class-detail', kwargs={
            'worksheet_pk': self.user2_worksheet.pk,
            'semester_pk': self.user2_semester.pk,
            'pk': self.user2_class.pk
        })
        response = self.client.patch(url, {'creditdf': True}, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.user2_class.refresh_from_db()
        self.assertFalse(self.user2_class.creditdf)

    def test_user_can_delete_own_class(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-class-detail', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'semester_pk': self.user1_semester.pk,
            'pk': self.user1_class.pk
        })
        response = self.client.delete(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(
            UserWorksheetClass.objects.filter(pk=self.user1_class.pk).exists()
        )

    def test_user_cannot_delete_other_users_class(self):
        self.client.force_login(user=self.user1)
        url = reverse('semester-class-detail', kwargs={
            'worksheet_pk': self.user2_worksheet.pk,
            'semester_pk': self.user2_semester.pk,
            'pk': self.user2_class.pk
        })
        response = self.client.delete(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertTrue(
            UserWorksheetClass.objects.filter(pk=self.user2_class.pk).exists()
        )

    def test_user_cannot_access_class_via_wrong_semester(self):
        """User1 tries to access their class but through the wrong semester URL."""
        # Create another semester for user1
        other_semester = UserWorksheetSemester.objects.create(
            worksheet=self.user1_worksheet, year=2025, season='SP'
        )
        self.client.force_login(user=self.user1)
        url = reverse('semester-class-detail', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'semester_pk': other_semester.pk,
            'pk': self.user1_class.pk
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)


class CustomCourseTests(APITestCase):
    def setUp(self):
        ClassPermissionTests.setUp(self)
        self.client.force_login(self.user1)
        self.url = reverse('semester-class-list', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'semester_pk': self.user1_semester.pk,
        })
        self.custom = {
            'title': 'Independent Study', 'code': '',
            'credits': 1.5, 'distribution': 'Hu',
        }

    def test_custom_course_persists_in_nested_worksheet_and_can_be_deleted(self):
        response = self.client.post(self.url, {'custom_course': self.custom},
                                    format='json', secure=True)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['custom_course'], self.custom)
        self.assertIsNone(response.data['course'])
        worksheet = self.client.get(reverse('worksheet-detail', kwargs={
            'pk': self.user1_worksheet.pk,
        }), secure=True)
        self.assertEqual(worksheet.status_code, 200)
        saved = worksheet.data['semesters'][0]['classes'][-1]
        self.assertEqual(saved['custom_course'], self.custom)
        response = self.client.delete(f"{self.url}{saved['id']}/", secure=True)
        self.assertEqual(response.status_code, 204)

    def test_invalid_custom_course_is_rejected(self):
        for field, value in [('title', ''), ('credits', 0), ('credits', 1.25),
                             ('distribution', 'invalid'), ('code', 'X' * 25)]:
            with self.subTest(field=field, value=value):
                response = self.client.post(self.url, {
                    'custom_course': {**self.custom, field: value},
                }, format='json', secure=True)
                self.assertEqual(response.status_code, 400, response.data)

    def test_exactly_one_course_source_is_required(self):
        for payload in [{}, {'course': self.course.external_id, 'custom_course': self.custom}]:
            response = self.client.post(self.url, payload, format='json', secure=True)
            self.assertEqual(response.status_code, 400, response.data)

    def test_custom_course_cannot_be_created_in_another_users_worksheet(self):
        url = reverse('semester-class-list', kwargs={
            'worksheet_pk': self.user2_worksheet.pk,
            'semester_pk': self.user2_semester.pk,
        })
        response = self.client.post(url, {'custom_course': self.custom},
                                    format='json', secure=True)
        self.assertEqual(response.status_code, 404)

    def test_completed_custom_course_can_be_audited(self):
        self.user1.class_year = 2027
        self.user1.save(update_fields=['class_year'])
        self.user1_semester.is_completed = True
        self.user1_semester.save(update_fields=['is_completed'])
        # The catalog fixture has no course codes; only audit the custom entry.
        self.user1_class.delete()
        response = self.client.post(self.url, {'custom_course': self.custom},
                                    format='json', secure=True)
        class_id = response.data['id']
        selected = WorksheetMajor.objects.create(
            worksheet=self.user1_worksheet, major_id='computer_science', program_id='ba',
        )
        response = self.client.post(reverse('ws-major-audit', args=[
            self.user1_worksheet.pk, selected.pk,
        ]), secure=True)
        self.assertEqual(response.status_code, 200, response.data)
        attempt = response.data['attempts'][0]
        self.assertEqual(attempt['canonical_course_id'], f'CUSTOM{class_id}')
        self.assertEqual(attempt['enrolled_under_code'], 'Independent Study*')
        self.assertEqual(attempt['earned_credit_units'], 3)

    def test_custom_course_code_reaches_the_engine_without_catalog_identity(self):
        from unittest.mock import patch
        from majors.audit import audit_ir
        from mql_audit.predicates import EvaluationContext, evaluate_predicate

        self.user1.class_year = 2027
        self.user1.save(update_fields=['class_year'])
        self.user1_semester.is_completed = True
        self.user1_semester.save(update_fields=['is_completed'])
        self.user1_class.delete()
        self.custom.update(code='ENGL 5555', distribution='WR')
        first = UserWorksheetClass.objects.create(
            worksheet_semester=self.user1_semester, custom_course=self.custom,
        )
        second = UserWorksheetClass.objects.create(
            worksheet_semester=self.user1_semester, custom_course=self.custom,
        )
        selected = WorksheetMajor.objects.create(
            worksheet=self.user1_worksheet, major_id='general_degree', program_id='general_degree',
        )
        with patch('majors.audit.audit_ir', wraps=audit_ir) as engine:
            response = self.client.post(reverse('ws-major-audit', args=[
                self.user1_worksheet.pk, selected.pk,
            ]), secure=True)
        self.assertEqual(response.status_code, 200, response.data)
        catalog, transcript = engine.call_args.args[2:4]
        custom_courses = [course for course in catalog['courses'] if course['subject'] == 'CUSTOM']
        self.assertEqual(len(custom_courses), 2)
        self.assertEqual({course['canonical_course_id'] for course in custom_courses},
                         {f'CUSTOM{first.pk}', f'CUSTOM{second.pk}'})
        for course in custom_courses:
            self.assertEqual(course['code'], 'ENGL 5555*')
            self.assertEqual(course['codes'], ['ENGL 5555*'])
            self.assertEqual(course['distributions'], ['WR'])
        for attempt in transcript['attempts']:
            self.assertEqual(attempt['enrolled_under_code'], 'ENGL 5555*')
            self.assertNotEqual(attempt['canonical_course_id'], 'ENGL5555')
        context = EvaluationContext(custom_courses[0], transcript['attempts'][0], {})
        self.assertTrue(evaluate_predicate({
            'kind': 'COMPARE', 'operator': 'CONTAINS', 'value': 'WR',
            'field': {'target': 'CATALOG_COURSE', 'field': 'distributionals', 'type': 'STRING_SET'},
        }, context, {}))
        for mode in ['CANONICAL', 'ENROLLED_AS', 'ANY_CROSSLISTING']:
            self.assertFalse(evaluate_predicate({
                'kind': 'COMPARE', 'operator': 'EQ', 'value': 'ENGL5555',
                'field': {'target': 'CATALOG_COURSE', 'field': 'code',
                          'type': 'COURSE_CODE', 'course_code_match': mode},
            }, context, {}))


class WorksheetMajorPermissionTests(APITestCase):
    """Test permissions for WorksheetMajor endpoints."""

    def setUp(self):
        self.user1 = User.objects.create_user(
            username='user1', password='testpass123'
        )
        self.user2 = User.objects.create_user(
            username='user2', password='testpass123'
        )
        self.user1_worksheet = UserWorksheet.objects.create(
            user=self.user1, name='User1 Worksheet'
        )
        self.user2_worksheet = UserWorksheet.objects.create(
            user=self.user2, name='User2 Worksheet'
        )
        self.user1_major = WorksheetMajor.objects.create(
            worksheet=self.user1_worksheet,
            major_id='computer_science',
            program_id='ba',
        )
        self.user2_major = WorksheetMajor.objects.create(
            worksheet=self.user2_worksheet,
            major_id='mathematics',
            program_id='ba',
        )

    def test_unauthenticated_cannot_list_majors(self):
        url = reverse('ws-major-list', kwargs={
            'worksheet_pk': self.user1_worksheet.pk
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_user_can_list_majors_in_own_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('ws-major-list', kwargs={
            'worksheet_pk': self.user1_worksheet.pk
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]['major_id'], 'computer_science')

    def test_user_cannot_list_majors_in_other_users_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('ws-major-list', kwargs={
            'worksheet_pk': self.user2_worksheet.pk
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 0)

    def test_user_can_add_major_to_own_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('ws-major-list', kwargs={
            'worksheet_pk': self.user1_worksheet.pk
        })
        response = self.client.post(url, {
            'major_id': 'physics',
            'program_id': 'bs',
        }, format='json', secure=True)
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertTrue(
            WorksheetMajor.objects.filter(
                worksheet=self.user1_worksheet,
                major_id='physics',
            ).exists()
        )

    def test_user_cannot_add_major_to_other_users_worksheet(self):
        self.client.force_login(user=self.user1)
        url = reverse('ws-major-list', kwargs={
            'worksheet_pk': self.user2_worksheet.pk
        })
        response = self.client.post(url, {
            'major_id': 'physics',
            'program_id': 'bs',
        }, format='json', secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_cannot_add_duplicate_major(self):
        self.client.force_login(user=self.user1)
        url = reverse('ws-major-list', kwargs={
            'worksheet_pk': self.user1_worksheet.pk
        })
        response = self.client.post(url, {
            'major_id': 'computer_science',
            'program_id': 'ba',
        }, format='json', secure=True)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_can_add_same_major_different_specialization(self):
        self.client.force_login(user=self.user1)
        url = reverse('ws-major-list', kwargs={
            'worksheet_pk': self.user1_worksheet.pk
        })
        response = self.client.post(url, {
            'major_id': 'computer_science',
            'program_id': 'bs',
        }, format='json', secure=True)
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(
            WorksheetMajor.objects.filter(
                worksheet=self.user1_worksheet,
                major_id='computer_science',
            ).count(),
            2,
        )

    def test_user_can_retrieve_own_major(self):
        self.client.force_login(user=self.user1)
        url = reverse('ws-major-detail', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'pk': self.user1_major.pk,
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['major_id'], 'computer_science')

    def test_user_cannot_retrieve_other_users_major(self):
        self.client.force_login(user=self.user1)
        url = reverse('ws-major-detail', kwargs={
            'worksheet_pk': self.user2_worksheet.pk,
            'pk': self.user2_major.pk,
        })
        response = self.client.get(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_user_can_delete_own_major(self):
        self.client.force_login(user=self.user1)
        url = reverse('ws-major-detail', kwargs={
            'worksheet_pk': self.user1_worksheet.pk,
            'pk': self.user1_major.pk,
        })
        response = self.client.delete(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(
            WorksheetMajor.objects.filter(pk=self.user1_major.pk).exists()
        )

    def test_user_cannot_delete_other_users_major(self):
        self.client.force_login(user=self.user1)
        url = reverse('ws-major-detail', kwargs={
            'worksheet_pk': self.user2_worksheet.pk,
            'pk': self.user2_major.pk,
        })
        response = self.client.delete(url, secure=True)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertTrue(
            WorksheetMajor.objects.filter(pk=self.user2_major.pk).exists()
        )
