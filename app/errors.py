"""Error responses matching guide section 4:
{error: {code, message, fields?}} with 400, 401, 404, 409, 412, 429.
"""
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


class ApiError(Exception):
    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        fields: dict | None = None,
        headers: dict | None = None,
    ):
        self.status = status
        self.code = code
        self.message = message
        self.fields = fields
        self.headers = headers


def error_payload(code: str, message: str, fields: dict | None = None) -> dict:
    err: dict = {"code": code, "message": message}
    if fields:
        err["fields"] = fields
    return {"error": err}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api_handler(_: Request, exc: ApiError):
        return JSONResponse(
            error_payload(exc.code, exc.message, exc.fields),
            status_code=exc.status,
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def _validation_handler(_: Request, exc: RequestValidationError):
        fields = {}
        for err in exc.errors():
            loc_parts = err.get("loc", [])
            key = ".".join(str(p) for p in loc_parts[1:]) if len(loc_parts) > 1 else "body"
            fields[key] = err.get("msg", "Invalid value")
        return JSONResponse(
            error_payload("validation_error", "Invalid request.", fields),
            status_code=400,
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http_handler(_: Request, exc: StarletteHTTPException):
        code = "not_found" if exc.status_code == 404 else f"http_{exc.status_code}"
        return JSONResponse(
            error_payload(code, str(exc.detail)),
            status_code=exc.status_code,
        )
