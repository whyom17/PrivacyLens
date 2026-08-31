from __future__ import annotations

import logging

from server.schemas.contracts import AgentStepRequest, AgentStepResponse
from server.vlm.client import VlmClient, VlmError
from server.vlm.parse import parse_agent_step_response
from server.vlm.prompt import build_planner_prompt

logger = logging.getLogger("privacylens")


async def run_agent_step(
    request: AgentStepRequest,
    vlm: VlmClient,
) -> AgentStepResponse:
    prompt = build_planner_prompt(request)
    image = request.context.image
    logger.info(
        "vlm_complete",
        extra={
            "step_index": request.step_index,
            "image_bytes": (len(image.data_base64) * 3) // 4,
            "element_count": len(request.context.elements),
            "redaction_count": len(request.context.redactions),
        },
    )
    try:
        raw_text = await vlm.complete(
            prompt=prompt,
            image_mime=image.mime_type,
            image_base64=image.data_base64,
        )
    except VlmError:
        raise
    except Exception as exc:
        raise VlmError("VLM complete() failed") from exc
    return parse_agent_step_response(raw_text, request.context)
