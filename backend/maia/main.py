"""FastAPI application entry point."""

import importlib
import logging
import threading
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from maia.api import chat, demo, health, voice
from maia.config import get_settings


def configure_logging() -> None:
    """Show MAIA's own INFO logs (model and tool timings). Uvicorn only sets up its own
    loggers, so without this they would be dropped."""
    maia_logger = logging.getLogger("maia")
    if not maia_logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
        maia_logger.addHandler(handler)
        maia_logger.setLevel(logging.INFO)
        maia_logger.propagate = False


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # Importing litellm takes over a second (it loads a model price list). Do it in the
    # background at startup, so the first technician's message does not pay for it.
    if get_settings().preload_litellm:
        threading.Thread(target=importlib.import_module, args=("litellm",), daemon=True).start()
    yield


def create_app() -> FastAPI:
    """Build the application. A factory makes it easy to create fresh apps in tests."""
    configure_logging()
    settings = get_settings()
    app = FastAPI(
        title="MAIA", description="Maintenance AI Assistant", version="0.1.0", lifespan=lifespan
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.frontend_origin],
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(health.router)
    app.include_router(chat.router)
    app.include_router(demo.router)
    app.include_router(voice.router)
    return app


app = create_app()
