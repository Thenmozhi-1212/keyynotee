from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI, Request
from fastapi.responses import RedirectResponse
from app.bootstrap import ensure_bootstrap
from app.db import SessionLocal, engine
from app.errors import install_error_handlers
from app.models import Base
from app.routers import (
    admin, after_items, audit, auth, budget, checkin, guests, hampers,
    hospitality, invitations, issues, overview, parking, people, production,
    run_of_show, seating, settings, tasks, vendors,
)






@asynccontextmanager
async def lifespan(_: FastAPI):
    # Auto-create tables on startup (no Alembic per requirements)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        ensure_bootstrap(db)
    yield


app = FastAPI(
    title="Keynote Event Desk API",
    version="1.0.0",
    lifespan=lifespan,
)
install_error_handlers(app)


@app.middleware("http")
async def no_store_middleware(request: Request, call_next):
    # Requirement: Set Cache-Control: no-store on every API response
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse(url="/docs")


@app.get("/health")
def health():
    return {"ok": True}


api = APIRouter(prefix="/api/v1")
api.include_router(auth.router)
api.include_router(settings.router)
api.include_router(guests.router)
api.include_router(seating.router)
api.include_router(checkin.router)
api.include_router(invitations.router)
api.include_router(hampers.router)
api.include_router(hospitality.router)
api.include_router(parking.router)
api.include_router(run_of_show.router)
api.include_router(production.router)
api.include_router(budget.router)
api.include_router(people.router)
api.include_router(vendors.router)
api.include_router(tasks.router)
api.include_router(issues.router)
api.include_router(after_items.router)
api.include_router(overview.router)
api.include_router(audit.router)
api.include_router(admin.router)



app.include_router(api)