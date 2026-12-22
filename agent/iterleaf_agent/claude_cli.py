"""Claude Code CLI(`claude -p`)를 LangChain 채팅 모델처럼 쓰는 어댑터. 구독 인증으로 호출하며 API 키는 쓰지 않는다.
도구 호출은 JSON 스키마({tool_calls, message})로 받아 LangChain 도구 호출로 바꾼다. Deep Agents 하네스는 그대로 쓴다."""
import json, os, subprocess, tempfile, uuid
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.utils.function_calling import convert_to_openai_tool

PROTOCOL = """ACTION PROTOCOL
You have NO native tools: never try to invoke anything directly, and do not use any tool other than returning your answer. The ACTIONS listed below are
virtual: you request them only by writing them into the JSON you return, and the host runs them. Reply with JSON only: {"tool_calls": [{"name": ..., "arguments": {...}}], "message": "..."}.
- To act, put one or more action requests in tool_calls (independent calls may be batched) and leave message empty.
- When you are finished or answer the user directly, leave tool_calls empty and write the final text in message.
- Use only the listed actions with arguments matching their schemas. Never write action results yourself; they arrive in the next turn.
"""


REMINDER = "\n\n[HOST NOTE] Answer now with the JSON object only. To use an action, write it in tool_calls; never call anything natively (you have no native tools)."


def _txt(m) -> str:
    c = m.content
    return c if isinstance(c, str) else "".join(b.get("text", "") for b in c if isinstance(b, dict))


def _vocab(text: str) -> str:
    """안쪽 Claude가 '도구'를 네이티브 도구 호출로 착각하지 않게 어휘를 바꾼다(식별자 write_todos 등은 그대로)."""
    for a, b in (("tool_calls", "\0"), ("tools", "actions"), ("Tools", "Actions"), ("tool", "action"), ("Tool", "Action"), ("\0", "tool_calls")):
        text = text.replace(a, b)
    return text


def render(messages) -> tuple[str, str]:
    """(시스템 프롬프트, 대화 기록)으로 나눈다."""
    system, out = [], []
    for m in messages:
        if isinstance(m, SystemMessage):
            system.append(_txt(m))
        elif isinstance(m, HumanMessage):
            out.append("[USER]\n" + _txt(m))
        elif isinstance(m, AIMessage):
            parts = [_txt(m)] if _txt(m) else []
            parts += [f"REQUESTED ACTION {c['name']} {json.dumps(c['args'], ensure_ascii=False)} (id {c['id']})" for c in m.tool_calls]
            out.append("[ASSISTANT]\n" + "\n".join(parts))
        elif isinstance(m, ToolMessage):
            out.append(f"[ACTION RESULT {m.name} id={m.tool_call_id}]\n{_txt(m)}")
    return _vocab("\n\n".join(system)), "\n\n".join(out) + REMINDER


class ClaudeCLIChat(BaseChatModel):
    model: str = "sonnet"
    tool_specs: list = []
    timeout: int = 300

    @property
    def _llm_type(self) -> str:
        return "claude-cli"

    def bind_tools(self, tools, **kw):
        return self.model_copy(update={"tool_specs": [convert_to_openai_tool(t)["function"] for t in tools]})

    def _generate(self, messages, stop=None, run_manager=None, **kw):
        system, convo = render(messages)
        names = [t["name"] for t in self.tool_specs]
        schema = {"type": "object", "required": ["tool_calls", "message"], "properties": {
            "tool_calls": {"type": "array", "items": {"type": "object", "required": ["name", "arguments"],
                           "properties": {"name": {"type": "string", "enum": names}, "arguments": {"type": "object"}}}},
            "message": {"type": "string"}}}
        tools = "\n".join(f"* {t['name']}: {t.get('description', '')}\n  arguments schema: {json.dumps(t.get('parameters', {}), ensure_ascii=False)}" for t in self.tool_specs)
        env = {k: v for k, v in os.environ.items() if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")}  # 구독 인증만 사용
        cmd = ["claude", "-p", "--model", self.model, "--tools", "", "--no-session-persistence", "--setting-sources", "",
               "--disable-slash-commands", "--max-turns", "6",  # 형식에 맞는 출력을 다시 내는 내부 턴 여유(3이면 가끔 error_max_turns로 끝났다)
               "--strict-mcp-config", "--system-prompt", system + "\n\n" + PROTOCOL + "\nVIRTUAL ACTIONS:\n" + tools,
               "--output-format", "json", "--json-schema", json.dumps(schema)]
        p = subprocess.run(cmd, input=convo, capture_output=True, text=True, timeout=self.timeout, env=env, cwd=tempfile.gettempdir())
        try:
            r = json.loads(p.stdout)
        except json.JSONDecodeError:
            raise RuntimeError(f"claude CLI failed (exit {p.returncode}): {(p.stderr or p.stdout)[:300]}")
        if p.returncode != 0 or r.get("is_error"):
            raise RuntimeError(f"claude CLI error: {str(r.get('result') or r.get('subtype'))[:300]}")  # 결과 없이 끝나면 종료 사유를 남긴다
        out = r.get("structured_output") or json.loads(r["result"])
        calls = [{"name": c["name"], "args": c.get("arguments", {}), "id": "call_" + uuid.uuid4().hex[:8], "type": "tool_call"} for c in out["tool_calls"]]
        u = r.get("usage", {})
        i = u.get("input_tokens", 0) + u.get("cache_creation_input_tokens", 0) + u.get("cache_read_input_tokens", 0)
        o = u.get("output_tokens", 0)
        msg = AIMessage(content="" if calls else out["message"], tool_calls=calls, usage_metadata={"input_tokens": i, "output_tokens": o, "total_tokens": i + o},
                        response_metadata={"finish_reason": "tool_calls" if calls else "stop", "cost_usd": r.get("total_cost_usd"), "cli_turns": r.get("num_turns")})
        return ChatResult(generations=[ChatGeneration(message=msg)])
