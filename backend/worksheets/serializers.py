import math

from rest_framework import serializers
from drf_spectacular.extensions import OpenApiSerializerFieldExtension
from .models import UserWorksheet, UserWorksheetSemester, UserWorksheetClass
from courses.models import Course, CourseInstance, Distributionals


class CustomCourseSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=200)
    code = serializers.CharField(max_length=24, allow_blank=True)
    credits = serializers.FloatField(min_value=0.5)
    distribution = serializers.ChoiceField(choices=Distributionals.choices)

    def validate_credits(self, value):
        if not math.isfinite(value) or not (value * 2).is_integer():
            raise serializers.ValidationError("Credits must be in increments of 0.5.")
        return value


class CustomCourseSchema(OpenApiSerializerFieldExtension):
    target_class = CustomCourseSerializer

    def map_serializer_field(self, auto_schema, direction):
        # OpenAPI 3.0 needs nullable on the object itself, not around an allOf reference.
        return auto_schema.resolve_serializer(self.target, direction).schema


class UserWorksheetClassSerializer(serializers.ModelSerializer):
    custom_course = CustomCourseSerializer(required=False, allow_null=True)
    course = serializers.SlugRelatedField(
        slug_field='external_id',
        queryset=Course.objects.all(),
        allow_null=True,
        required=False
    )
    course_instance = serializers.SlugRelatedField(
        slug_field='external_id',
        queryset=CourseInstance.objects.all(),
        allow_null=True,
        required=False
    )

    class Meta:
        model = UserWorksheetClass
        fields = [
            'id', 'course', 'course_instance', 'custom_course', 'creditdf', 'grade',
            'grading_mode', 'graduate_grade', 'source', 'enrolled_course_code',
            'year_of_study_override',
        ]

    def validate_grading_mode(self, value):
        allowed = {"letter", "crdf", "pass_fail"}
        if value not in allowed:
            raise serializers.ValidationError(f"must be one of {sorted(allowed)}")
        return value

    def validate_source(self, value):
        allowed = {"yale", "summer", "study_abroad", "transfer", "acceleration"}
        if value not in allowed:
            raise serializers.ValidationError(f"must be one of {sorted(allowed)}")
        return value

    def validate_year_of_study_override(self, value):
        if value is not None and value not in {1, 2, 3, 4}:
            raise serializers.ValidationError("must be between 1 and 4")
        return value

    def validate(self, attrs):
        attrs = super().validate(attrs)
        sources = [attrs.get(name, getattr(self.instance, name, None))
                   for name in ('course', 'course_instance', 'custom_course')]
        if sum(value is not None for value in sources) != 1:
            raise serializers.ValidationError(
                "Provide exactly one of course, course_instance, or custom_course."
            )
        enrolled = attrs.get("enrolled_course_code")
        if enrolled is None:
            return attrs

        instance = attrs.get("course_instance")
        course = attrs.get("course")
        if self.instance is not None:
            instance = instance or self.instance.course_instance
            course = course or self.instance.course

        if instance is not None:
            codes = instance.course_codes.all()
        elif course is not None:
            codes = CourseInstance.objects.filter(course=course).values_list(
                "course_codes__department", "course_codes__number"
            )
            available = {
                f"{department}{number}".replace(" ", "").upper()
                for department, number in codes if department and number
            }
            normalized = enrolled.replace(" ", "").upper()
            if normalized and normalized not in available:
                raise serializers.ValidationError({
                    "enrolled_course_code": "not a code for this course"
                })
            return attrs
        else:
            return attrs

        available = {
            f"{code.department}{code.number}".replace(" ", "").upper()
            for code in codes
        }
        normalized = enrolled.replace(" ", "").upper()
        if normalized and normalized not in available:
            raise serializers.ValidationError({
                "enrolled_course_code": "not a code for this course offering"
            })
        return attrs


class UserWorksheetSemesterSerializer(serializers.ModelSerializer):
    classes = UserWorksheetClassSerializer(
        many=True, read_only=True, source='userworksheetclass_set')

    class Meta:
        model = UserWorksheetSemester
        fields = ['id', 'year', 'season', 'title', 'is_completed', 'classes']

    DUPLICATE_MESSAGE = "A semester with this term and year already exists in this worksheet."

    def validate(self, attrs):
        attrs = super().validate(attrs)

        # Resolve the worksheet: from the existing instance on update,
        # otherwise from the URL (worksheet_pk) on create.
        if self.instance is not None:
            worksheet_id = self.instance.worksheet_id
        else:
            view = self.context.get('view')
            worksheet_id = view.kwargs.get('worksheet_pk') if view else None
        if worksheet_id is None:
            return attrs

        year = attrs.get('year', getattr(self.instance, 'year', None))
        season = attrs.get('season', getattr(self.instance, 'season', None))

        duplicates = UserWorksheetSemester.objects.filter(
            worksheet_id=worksheet_id, year=year, season=season
        )
        request = self.context.get('request')
        if request is not None:
            # Only check the caller's own worksheets; other users' worksheets
            # are rejected with a 404 by the view.
            duplicates = duplicates.filter(worksheet__user=request.user)
        if self.instance is not None:
            duplicates = duplicates.exclude(pk=self.instance.pk)
        if duplicates.exists():
            raise serializers.ValidationError(
                {'non_field_errors': [self.DUPLICATE_MESSAGE]})
        return attrs


class UserWorksheetSerializer(serializers.ModelSerializer):
    semesters = UserWorksheetSemesterSerializer(
        many=True, read_only=True, source='userworksheetsemester_set')

    class Meta:
        model = UserWorksheet
        fields = ['id', 'name', 'semesters']
        read_only_fields = ['user']
