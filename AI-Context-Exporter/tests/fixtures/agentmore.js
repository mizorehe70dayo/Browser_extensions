// Synthetic data based on the inspected public API shape; no user's conversation.
export const shareUrl = "https://agentmore.chatglm.cn/shareDetail/aaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbb?share_conversation_id=cccccccccccccccccccccccc&share_by=private-tracking-value";
export function fixture() {
  return {
    status: 0, message: "success", result: {
      user_info: { id: "fixture-user-id", nickname: "测试用户", avatar: "https://example.com/avatar" },
      agent_info: { name: "通用助手", description: "测试助手", claw_type: "pipi" },
      chat_type: "solo", extra: null,
      messages: [{
        id: "row-1", message_id: "90071992547409931234", conversation_id: "conversation-1",
        create_time: "2026-11-11 13:04:09", update_time: "2026-11-11 13:04:10",
        input: { role: "user", content: [{ type: "text", text: "第一行\\r\\n第二行\\r\\n第三行" }], meta_data: { selected_model: "glm-5.3", reasoning_effort: "high", output_models: { agent: "glm-5.3" } } },
        output: { role: "assistant", status: "finish", last_error: {}, parts: [
          { role: "assistant", model: "ping_package", content: [], meta_data: {} },
          { role: "assistant", model: "workspace", content: [], meta_data: { agent: { node: "up_workspace" } } },
          { role: "assistant", model: "moe_53", logic_id: "think-1", status: "finish", state: { start_time_ms: 1794373451226, end_time_ms: 1794373452535 }, content: [{ type: "think", think: "测试思考" }] },
          { role: "assistant", model: "moe_53", logic_id: "tool-1", content: [{ type: "tool_calls", tool_calls: { id: "call-1", name: "Search", arguments: '{"query":"测试"}' } }] },
          { role: "tool", model: "moe_53", logic_id: "result-1", content: [{ type: "tool_result", content: '{"content":[{"type":"text","text":"测试工具结果"}]}' }] },
          { role: "assistant", model: "moe_53", logic_id: "answer-1", content: [{ type: "text", text: "回答正文\n\n```js\nconst x = '\\n';\n```" }] }
        ] }
      }, {
        id: "row-2", message_id: "90071992547409931235", conversation_id: "conversation-1", create_time: "2026-11-13 16:48:14", update_time: "2026-11-13 16:48:14",
        input: { role: "user", content: [{ type: "text", text: "看看文件" }, { type: "file", file: { name: "test.pdf", url: "https://example.com/test.pdf" } }] },
        output: { role: "assistant", status: "interrupted", parts: [{ role: "assistant", model: "other-model", content: [
          { type: "text", text: "部分回答" }, { type: "future_widget", payload: { html: "<script>example()</script>", data: [1, 2] } },
          { type: "search_results", results: [{ title: "来源", url: "https://example.com/source" }] }
        ] }] }
      }]
    }
  };
}
