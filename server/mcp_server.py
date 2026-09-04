"""
SecureLens Model Context Protocol (MCP) Server.
Standard STDIO JSON-RPC MCP server enabling external agents to control browser actions
while strictly guaranteeing local-only PII redaction and zero raw context leaks.

Tools exposed:
  1. capture_sanitized_view: Validates & returns sanitized visual context.
  2. list_available_actions: Enumerates valid, non-sensitive DOM actions.
  3. execute_action: Validates and executes proposed action with local risk authorization.
"""
from __future__ import annotations

import json
import sys
from typing import Any, Dict
from pydantic import ValidationError

from server.agent.mcp_bridge import (
    McpBridgeError,
    McpPrivacyViolationError,
    capture_sanitized_view,
    list_available_actions,
    validate_and_execute_mcp_action,
)
from server.schemas.contracts import AgentAction, SanitizedContext

MCP_TOOLS = [
    {
        "name": "capture_sanitized_view",
        "description": "Validates and parses sanitized browser view (screen + metadata). Fails if raw secret strings are present.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "raw_payload": {"type": "object", "description": "SanitizedContext payload JSON"}
            },
            "required": ["raw_payload"],
        },
    },
    {
        "name": "list_available_actions",
        "description": "Lists non-sensitive interactive UI elements available on the sanitized page.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "context": {"type": "object", "description": "SanitizedContext dict"}
            },
            "required": ["context"],
        },
    },
    {
        "name": "execute_action",
        "description": "Validates and executes a proposed agent action locally. Flags high-risk actions for user confirmation.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": {"type": "object", "description": "AgentAction payload (type, target, value_source)"},
                "context": {"type": "object", "description": "SanitizedContext dict"},
            },
            "required": ["action", "context"],
        },
    },
]


def handle_mcp_request(request: Dict[str, Any]) -> Dict[str, Any]:
    req_id = request.get("id")
    method = request.get("method")
    params = request.get("params", {})

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "SecureLens MCP Server", "version": "1.0.0"},
            },
        }

    if method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"tools": MCP_TOOLS},
        }

    if method == "tools/call":
        name = params.get("name")
        arguments = params.get("arguments", {})
        try:
            if name == "capture_sanitized_view":
                raw_payload = arguments.get("raw_payload", {})
                ctx = capture_sanitized_view(raw_payload)
                content = [{"type": "text", "text": ctx.model_dump_json()}]

            elif name == "list_available_actions":
                ctx = SanitizedContext.model_validate(arguments.get("context", {}))
                actions = list_available_actions(ctx)
                content = [{"type": "text", "text": json.dumps(actions)}]

            elif name == "execute_action":
                action = AgentAction.model_validate(arguments.get("action", {}))
                ctx = SanitizedContext.model_validate(arguments.get("context", {}))
                res = validate_and_execute_mcp_action(action, ctx)
                content = [{"type": "text", "text": json.dumps(res)}]

            else:
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32601, "message": f"Tool '{name}' not found"},
                }

            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"content": content, "isError": False},
            }

        except (McpBridgeError, McpPrivacyViolationError, ValidationError, ValueError) as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": f"Error: {str(exc)}"}],
                    "isError": True,
                },
            }

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method '{method}' not supported"},
    }


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
            response = handle_mcp_request(request)
            sys.stdout.write(json.dumps(response) + "\n")
            sys.stdout.flush()
        except Exception as exc:
            err_resp = {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32700, "message": f"Parse error: {str(exc)}"},
            }
            sys.stdout.write(json.dumps(err_resp) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
