import requests
from rest_framework import generics, status
from rest_framework.response import Response
from rest_framework.views import APIView
from .models import Course
from .serializers import CourseSerializer, CourseDetailSerializer, CourseIndexSerializer
from drf_spectacular.utils import extend_schema, OpenApiParameter

# Create your views here.


class CourseListView(generics.ListAPIView):
    serializer_class = CourseSerializer
    pagination_class = None

    def get_queryset(self):
        return Course.objects.prefetch_related(
            # Prefetch(
            'courseinstance_set__course_codes',
            'courseinstance_set__course_professors',
            # queryset=CourseInstance.objects.select_related('course')
            # .prefetch_related('course_professors', 'course_codes')
            # ),
            'course_tags',
            'distributionals'
        ).all()

class CourseIndexView(generics.ListAPIView):
    serializer_class = CourseIndexSerializer
    pagination_class = None

    def get_queryset(self):
        return Course.objects.prefetch_related(
            'courseinstance_set__course_codes',
            'distributionals',
        ).all()

class CourseDetailView(generics.RetrieveAPIView):
    serializer_class = CourseDetailSerializer
    lookup_field = 'external_id'

    queryset = Course.objects.prefetch_related(
        'courseinstance_set__course_professors',
        'distributionals',
        'course_tags',
    )


class CourseTableDetailProxyView(APIView):
    """
    Proxy selected CourseTable modal fields by course code and optional season.
    This avoids browser CORS issues while reusing CourseTable's own data model.
    """

    graphql_endpoint = "https://api.coursetable.com/ferry/v1/graphql"
    timeout_seconds = 8

    @extend_schema(
        parameters=[
            OpenApiParameter('course_code', str, required=True),
            OpenApiParameter('season_code', str),
            OpenApiParameter('title', str),
        ],
        responses={
            200: {'type': 'object', 'required': ['listing'], 'properties': {'listing': {'type': 'object'}}},
            400: {'type': 'object', 'required': ['detail']},
            502: {'type': 'object', 'required': ['detail']},
        },
    )
    def get(self, request):
        course_code = (request.query_params.get("course_code") or "").strip()
        season_code = (request.query_params.get("season_code") or "").strip()
        # Not stripped: some CourseTable titles really end with a space and must match exactly
        title = request.query_params.get("title") or ""

        if not course_code:
            return Response(
                {"detail": "course_code query param is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # One query for every case: the optional filters go into $where.
        # Newest term first, so without season_code this returns the latest listing;
        # with season_code there is only one term, so it's ordered by crn as before.
        query = """
        query CourseListing($where: listings_bool_exp!) {
          listings(
            where: $where
            order_by: [{ season_code: desc }, { crn: asc }]
            limit: 1
          ) {
            listing_id
            crn
            course_code
            season_code
            school
            course {
              title
              description
              requirements
              syllabus_url
              course_home_url
              credits
              section
              classnotes
              regnotes
              rp_attr
              final_exam
              extra_info
              skills
              areas
              listings {
                course_code
                crn
              }
              course_professors {
                professor {
                  name
                }
              }
              course_meetings {
                days_of_week
                start_time
                end_time
              }
            }
          }
        }
        """

        where = {"course_code": {"_eq": course_code}}
        if season_code:
            where["season_code"] = {"_eq": season_code}
        if title.strip():
            # Several courses can share one code (e.g. ENGL 1014 seminars); the title picks the right one
            where["course"] = {"title": {"_eq": title}}
        variables = {"where": where}

        try:
            upstream = requests.post(
                self.graphql_endpoint,
                json={"query": query, "variables": variables},
                timeout=self.timeout_seconds,
            )
            upstream.raise_for_status()
            payload = upstream.json()
        except requests.RequestException:
            return Response(
                {"detail": "Unable to fetch CourseTable data right now."},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        except ValueError:
            return Response(
                {"detail": "Invalid response from CourseTable."},
                status=status.HTTP_502_BAD_GATEWAY,
            )

        if payload.get("errors"):
            return Response(
                {"detail": "CourseTable query failed.", "errors": payload["errors"]},
                status=status.HTTP_502_BAD_GATEWAY,
            )

        listings = (payload.get("data") or {}).get("listings") or []
        if not listings:
            return Response(
                {"detail": "No CourseTable listing found for this course."},
                status=status.HTTP_404_NOT_FOUND,
            )

        return Response({"listing": listings[0]})
