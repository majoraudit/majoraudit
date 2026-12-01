import re
import json
import logging
import os
from abc import ABC
from pathlib import Path

from django.http import JsonResponse, HttpResponse
from django.shortcuts import render
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

import json
from django.conf import settings
from django.shortcuts import get_object_or_404
from mql_audit import InputValidationError, SolveTimeoutError, UnsupportedSchemaError
from rest_framework import generics, permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.exceptions import ValidationError, NotFound, ParseError
from drf_spectacular.utils import extend_schema, OpenApiParameter
from backend.schema import (
    MAJOR_LIST, MAJOR, MQL, SOLVE_REQUEST, SOLVE_RESULT,
    BATCH_REQUEST, BATCH_RESULT,
)

from worksheets.models import UserWorksheet, WorksheetMajor
from worksheets.permissions import IsOwnerPermission

logger = logging.getLogger(__name__)

def validate_matching_eval(data: dict) -> tuple[bool, str]:
    """
    Validate the structure of matching_eval input.
    
    Returns:
        (is_valid, error_message)
    """
    if not isinstance(data, dict):
        return False, "Input must be a JSON object"
    
    if "results" not in data:
        return False, "Missing required field: results"
    
    if "allSelectedCourses" not in data:
        return False, "Missing required field: allSelectedCourses"
    
    if not isinstance(data["results"], list):
        return False, "Field 'results' must be an array"
    
    if not isinstance(data["allSelectedCourses"], list):
        return False, "Field 'allSelectedCourses' must be an array"
    
    # Validate each result has required structure
    for i, result in enumerate(data["results"]):
        if not isinstance(result, dict):
            return False, f"results[{i}] must be an object"
        
        if "requirement" not in result:
            return False, f"results[{i}] missing required field: requirement"
        
        if "selectedCourses" not in result:
            return False, f"results[{i}] missing required field: selectedCourses"
        
        req = result["requirement"]
        if not isinstance(req, dict):
            return False, f"results[{i}].requirement must be an object"
        
        required_req_fields = ["query", "description", "priority"]
        for field in required_req_fields:
            if field not in req:
                return False, f"results[{i}].requirement missing field: {field}"
    
    return True, ""


def create_error_response(message: str, status_code: int = 400) -> JsonResponse:
    """Create a standardized error response."""
    return JsonResponse(
        {
            "error": message,
            "status": "error"
        },
        status=status_code
    )


def create_success_response(data: dict, status_code: int = 200) -> JsonResponse:
    """Create a standardized success response."""
    return JsonResponse(data, status=status_code)


def get_request_object(request) -> dict:
    body = request.data
    if not isinstance(body, dict):
        raise ParseError('Expected a JSON object.')
    return body


@extend_schema(request={'application/json': SOLVE_REQUEST}, responses={200: SOLVE_RESULT})
@api_view(['POST'])
def solve_requirements(request):
    """
    Solve course matching requirements using CP-SAT.
    
    POST /api/solve/
    
    Request Body:
        {
            "matching_eval": { ... },  // Output from frontend MQL matcher
            "include_query": false      // Optional: include query in response
        }
    
    Response:
        {
            "status": "ok" | "no_solution",
            "status_cpsat": "OPTIMAL" | "FEASIBLE" | ...,
            "total_satisfied": 5,
            "total_courses": 8,
            "selected_courses": ["CPSC 201", ...],
            "selected_placements": ["PLACEMENT:uuid", ...],
            "per_requirement": [
                {
                    "description": "Take 2 CPSC courses",
                    "priority": 10,
                    "satisfied": true,
                    "selected": [
                        {
                            "course_id": "CPSC 201",
                            "selector_path": {
                                "selector_index": 0,
                                "selector_kind": "Range"
                            },
                            "group_index": 0
                        }
                    ]
                }
            ]
        }
    """
    body = get_request_object(request)
    solver = Solver(API_LATEST)
    
    try:
        # Extract parameters
        matching_eval = body.get("matching_eval")
        include_query = body.get("include_query", False)
        
        if matching_eval is None:
            return create_error_response("Missing required field: matching_eval")
        
        # Validate input structure
        is_valid, error_msg = validate_matching_eval(matching_eval)
        if not is_valid:
            return create_error_response(f"Invalid matching_eval structure: {error_msg}")
        
        # Run solver
        logger.info(f"Running solver with {len(matching_eval['results'])} requirements")
        result = solver.solve(matching_eval, include_query=include_query)
        
        # Convert to dict and return
        response_data = result.to_dict()
        logger.info(f"Solver completed: status={result.status}, satisfied={result.total_satisfied}/{len(matching_eval['results'])}")
        
        return create_success_response(response_data)
    
    except Exception as e:
        logger.error(f"Error in solve_requirements: {str(e)}", exc_info=True)
        return create_error_response(
            f"Internal server error: {str(e)}",
            status_code=500
        )


@extend_schema(request={'application/json': SOLVE_REQUEST}, responses={200: SOLVE_RESULT})
@api_view(['POST'])
def solve_requirements_detailed(request):
    """
    Solve course matching requirements with detailed query information.
    
    POST /api/solve/detailed/
    
    Same as solve_requirements but always includes query information in response.
    """
    body = get_request_object(request)
    solver = Solver(API_LATEST)
    try:
        matching_eval = body.get("matching_eval")
        
        if matching_eval is None:
            return create_error_response("Missing required field: matching_eval")
        
        is_valid, error_msg = validate_matching_eval(matching_eval)
        if not is_valid:
            return create_error_response(f"Invalid matching_eval structure: {error_msg}")
        
        result = solver.solve(matching_eval, include_query=True)
        return create_success_response(result.to_dict())
    
    except Exception as e:
        logger.error(f"Error in solve_requirements_detailed: {str(e)}", exc_info=True)
        return create_error_response(f"Internal server error: {str(e)}", status_code=500)


class SolverView(APIView):
    """
    Class-based view for solver operations.
    
    POST /api/solver/
        Run the solver with standard options
    """
    
    @extend_schema(request={'application/json': SOLVE_REQUEST}, responses={200: SOLVE_RESULT})
    def post(self, request):
        """Handle POST requests to solve requirements."""
        body = get_request_object(request)
        solver = Solver(API_LATEST)
        try:
            matching_eval = body.get("matching_eval")
            include_query = body.get("include_query", False)
            
            if matching_eval is None:
                return create_error_response("Missing required field: matching_eval")
            
            is_valid, error_msg = validate_matching_eval(matching_eval)
            if not is_valid:
                return create_error_response(f"Invalid matching_eval structure: {error_msg}")
            
            result = solver.solve(matching_eval, include_query=include_query)
            return create_success_response(result.to_dict())
        
        except Exception as e:
            logger.error(f"Error in SolverView.post: {str(e)}", exc_info=True)
            return create_error_response(f"Internal server error: {str(e)}", status_code=500)
    
    @extend_schema(responses={200: {'type': 'object', 'required': ['api', 'version', 'endpoints', 'documentation']}})
    def get(self, request):
        """Handle GET requests - return API documentation."""
        return create_success_response({
            "api": "Course Matching Solver",
            "version": "enhanced_v1",
            "endpoints": {
                "POST /api/solver/": "Solve course matching requirements",
                "POST /api/solve/": "Solve with standard options",
                "POST /api/solve/detailed/": "Solve with query details included",
                "GET /api/solve/health/": "Health check"
            },
            "documentation": "Send POST request with matching_eval in body"
        })


class BatchSolverView(APIView):
    """
    Batch solver for multiple independent matching problems.
    
    POST /api/solver/batch/
        Run solver on multiple matching_eval inputs
    """
    
    @extend_schema(request={'application/json': BATCH_REQUEST}, responses={200: BATCH_RESULT})
    def post(self, request):
        """
        Solve multiple matching problems in batch.
        
        Request Body:
            {
                "batch": [
                    {
                        "id": "student_1",
                        "matching_eval": { ... }
                    },
                    {
                        "id": "student_2", 
                        "matching_eval": { ... }
                    }
                ],
                "include_query": false
            }
        
        Response:
            {
                "results": [
                    {
                        "id": "student_1",
                        "status": "ok",
                        "result": { ... }
                    },
                    {
                        "id": "student_2",
                        "status": "no_solution",
                        "result": { ... }
                    }
                ],
                "summary": {
                    "total": 2,
                    "successful": 1,
                    "failed": 1
                }
            }
        """
        body = get_request_object(request)
        solver = Solver(API_LATEST)
        try:
            batch = body.get("batch", [])
            include_query = body.get("include_query", False)
            
            if not isinstance(batch, list):
                return create_error_response("Field 'batch' must be an array")
            
            if len(batch) == 0:
                return create_error_response("Batch cannot be empty")
            
            if len(batch) > 100:
                return create_error_response("Batch size cannot exceed 100")
            
            results = []
            successful = 0
            failed = 0
            
            for i, item in enumerate(batch):
                if not isinstance(item, dict):
                    results.append({
                        "id": f"item_{i}",
                        "status": "error",
                        "error": "Item must be an object"
                    })
                    failed += 1
                    continue
                
                item_id = item.get("id", f"item_{i}")
                matching_eval = item.get("matching_eval")
                
                if matching_eval is None:
                    results.append({
                        "id": item_id,
                        "status": "error",
                        "error": "Missing matching_eval"
                    })
                    failed += 1
                    continue
                
                is_valid, error_msg = validate_matching_eval(matching_eval)
                if not is_valid:
                    results.append({
                        "id": item_id,
                        "status": "error",
                        "error": f"Invalid structure: {error_msg}"
                    })
                    failed += 1
                    continue
                
                try:
                    result = solver.solve(matching_eval, include_query=include_query)
                    results.append({
                        "id": item_id,
                        "status": result.status,
                        "result": result.to_dict()
                    })
                    if result.ok:
                        successful += 1
                    else:
                        failed += 1
                except Exception as e:
                    logger.error(f"Error solving batch item {item_id}: {str(e)}")
                    results.append({
                        "id": item_id,
                        "status": "error",
                        "error": str(e)
                    })
                    failed += 1
            
            return create_success_response({
                "results": results,
                "summary": {
                    "total": len(batch),
                    "successful": successful,
                    "failed": failed
                }
            })
        
        except Exception as e:
            logger.error(f"Error in BatchSolverView.post: {str(e)}", exc_info=True)
            return create_error_response(f"Internal server error: {str(e)}", status_code=500)

def error(code, message, http_status, details=None):
    body = {"code": code, "message": message}
    if details is not None:
        body["details"] = details
    return Response(body, status=http_status)


class MajorListView(APIView):
    """
    List all available major templates.
    
    GET /api/majors/
    
    Response:
        [
            {
                "id": "computer_science",
                "name": "Computer Science"
            },
            ...
        ]
    """
    
    @extend_schema(operation_id="majors_list", responses={200: MAJOR_LIST})
    def get(self, request):
        year = request.query_params.get("catalog_year", settings.MAJORS_DEFAULT_CATALOG_YEAR)
        try:
            majors = catalog.list_majors(year)
        except (CatalogError, OSError, ValueError) as exc:
            return error("catalog_not_found", str(exc), status.HTTP_404_NOT_FOUND)
        return Response({"api_version": "2", "catalog_year": year, "majors_revision": catalog.revision, "majors": majors})



class MajorIDView(MajorOpView):
    """
    Get details for a specific major template.
    
    GET /api/majors/{major_id}/
    
    Response:
        {
            "name": "Computer Science",
            "description": "...",
            "specializations": [...],
            ...
        }
    """
    
    @extend_schema(responses={200: MAJOR})
    def get(self, request, major_id):
        year = request.query_params.get("catalog_year", settings.MAJORS_DEFAULT_CATALOG_YEAR)
        try:
            with path.open("r", encoding="utf-8") as f:
                data = json.load(f)
        except json.JSONDecodeError as e:
            raise ParseError(f"Invalid JSON file: {e.msg}")
        except OSError as e:
            raise ParseError(f"Unable to read file: {str(e)}")
        
        return Response(data)


class MajorIDMQLView(MajorOpView):
    """
    Get MQL template for a specific major and specialization.
    
    GET /api/majors/{major_id}/mql/?specialization={specialization}
    
    Response:
        {
            "version": "1.0",
            "requirements": [...]
        }
    """
    
    @extend_schema(
        parameters=[OpenApiParameter('specialization', str, required=True)],
        responses={200: MQL},
    )
    def get(self, request, major_id):
        major_id = self.validate_name(major_id, "major_id")
        specialization = self.validate_name(
            request.query_params.get("specialization"),
            "specialization",
        )
        
        path = self.build_safe_path(major_id, f"{specialization}.mql")
        
        if not path.is_file():
            print(f"MQL template not found: {path}")
            logger.warning(f"MQL template not found: {path}")
            raise NotFound("MQL template not found.")
        
        try:
            with path.open("r", encoding="utf-8") as f:
                data = f.read()
        except OSError as e:
            raise ParseError(f"Unable to read template file: {e}")
        
        try:
            asset = catalog.program(year, major_id, program_id)
        except (CatalogError, OSError, ValueError) as exc:
            return error("program_not_found", str(exc), status.HTTP_404_NOT_FOUND)
        return Response({
            "api_version": "2", "catalog_year": year, "majors_revision": catalog.revision,
            "program": {"major_id": major_id, "program_id": program_id, "semantic_program_id": asset.semantic_program_id, "schema_version": asset.ir["schema_version"], "requirements": asset.ir["requirements"], "choices": asset.ir.get("choices", []), "facts": asset.ir.get("facts", [])},
        })

@extend_schema(
    request={'application/json': {
        'type': 'object', 'required': ['courses', 'major_id', 'degree_type'],
        'properties': {
            'courses': {'type': 'array', 'minItems': 1, 'items': {'type': 'object'}},
            'major_id': {'type': 'string'}, 'degree_type': {'type': 'string'},
        },
    }},
    responses={200: SOLVE_RESULT},
)
@api_view(['POST'])
def check_major_status(request):
    """
    Check major completion status for a student's course list.
    
    POST /api/majors/check-status/
    
    Request Body:
        {
            "courses": [
                {
                    "codes": ["CPSC 201"],
                    "season_codes": ["202501"],
                    "dist": ["QR"],
                    "tags": []
                },
                ...
            ],
            "major_id": "computer_science",
            "degree_type": "standard"
        }
    
    Response:
        {
            "status": "ok",
            "total_satisfied": 8,
            "total_courses": 12,
            "per_requirement": [
                {
                    "description": "Intro Programming",
                    "satisfied": true,
                    "selected": [...]
                },
                ...
            ]
        }
    """
    body = get_request_object(request)
    course_list = body.get('courses', [])
    major_id = body.get('major_id')
    degree_type = body.get('degree_type')
    
    if not major_id:
        return Response(
            {"error": "major_id is required"},
            status=400
        )
    
    if not degree_type:
        return Response(
            {"error": "degree_type is required"},
            status=400
        )
    
    if not course_list:
        return Response(
            {"error": "courses list is required"},
            status=400
        )
    
    try:
        result = evaluate_major_template(major_id, degree_type, course_list)
        return Response(result)
    except ValidationError as e:
        return Response({"error": str(e)}, status=400)
    except NotFound as e:
        return Response({"error": str(e)}, status=404)
    except ParseError as e:
        return Response({"error": str(e)}, status=400)
    except Exception as e:
        logger.error(f"Error in check_major_status: {str(e)}", exc_info=True)
        return Response(
            {"error": f"Internal server error: {str(e)}"},
            status=500
        )


# ---------------------------------------------------------------------------
# Async Views (Django 4.1+)
# ---------------------------------------------------------------------------

from asgiref.sync import sync_to_async

@csrf_exempt
@require_http_methods(["POST"])
async def solve_requirements_async(request):
    """
    Async version of solve_requirements for better performance under load.
    
    POST /api/solve/async/
    """
    try:
        body = json.loads(request.body)
        matching_eval = body.get("matching_eval")
        include_query = body.get("include_query", False)
        
        if matching_eval is None:
            return create_error_response("Missing required field: matching_eval")
        
        is_valid, error_msg = validate_matching_eval(matching_eval)
        if not is_valid:
            return create_error_response(f"Invalid matching_eval structure: {error_msg}")
        
        # Run solver in thread pool to avoid blocking
        result = await sync_to_async(solve)(matching_eval, include_query)
        
        return create_success_response(result.to_dict())
    
    except json.JSONDecodeError as e:
        return create_error_response(f"Invalid JSON: {str(e)}")
    except Exception as e:
        logger.error(f"Error in solve_requirements_async: {str(e)}", exc_info=True)
        return create_error_response(f"Internal server error: {str(e)}", status_code=500)

class WorksheetMajorAuditView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    def post(self, request, worksheet_pk, pk):
        selected = get_object_or_404(WorksheetMajor.objects.select_related("worksheet__user").prefetch_related("attempt_approvals"), pk=pk, worksheet_id=worksheet_pk, worksheet__user=request.user)
        try:
            asset = catalog.program(selected.catalog_year, selected.major_id, selected.program_id)
            result, attempts = run_audit(selected, asset)
        except AuditDataConflict as exc:
            return error("audit_data_conflict", str(exc), status.HTTP_409_CONFLICT)
        except SolveTimeoutError as exc:
            return error("solver_timeout", str(exc), status.HTTP_503_SERVICE_UNAVAILABLE)
        except UnsupportedSchemaError as exc:
            return error("unsupported_schema", str(exc), status.HTTP_422_UNPROCESSABLE_ENTITY)
        except InputValidationError as exc:
            return error("invalid_audit_input", str(exc), status.HTTP_400_BAD_REQUEST)
        except (CatalogError, OSError, ValueError) as exc:
            return error("program_invalid", str(exc), status.HTTP_422_UNPROCESSABLE_ENTITY)
        return Response({
            "api_version": "2", "scope": "completed", "catalog_year": selected.catalog_year, "majors_revision": catalog.revision,
            "program": {"major_id": selected.major_id, "program_id": selected.program_id, "semantic_program_id": asset.semantic_program_id, "schema_version": asset.ir["schema_version"], "requirements": asset.ir["requirements"]},
            "attempts": attempts,
            "audit": result,
        })


class WorksheetMajorListCreateView(generics.ListCreateAPIView):
    serializer_class = WorksheetMajorSerializer
    permission_classes = [permissions.IsAuthenticated]
    def get_queryset(self):
        return WorksheetMajor.objects.filter(worksheet_id=self.kwargs["worksheet_pk"], worksheet__user=self.request.user).prefetch_related("attempt_approvals")
    def perform_create(self, serializer):
        worksheet = get_object_or_404(UserWorksheet, pk=self.kwargs["worksheet_pk"], user=self.request.user)
        serializer.save(worksheet=worksheet)


class WorksheetMajorDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = WorksheetMajorSerializer
    permission_classes = [permissions.IsAuthenticated]
    def get_queryset(self):
        return WorksheetMajor.objects.filter(
            worksheet_id=self.kwargs['worksheet_pk'],
            worksheet__user=self.request.user,
        )
