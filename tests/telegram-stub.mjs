// Preloaded in the proxy child only. Simulate a Telegram approval without network access.
import assert from "node:assert/strict";

let callback;
globalThis.fetch = async (url, init) => {
  assert.match(url, /^https:\/\/api\.telegram\.org\/bot123:test\//);
  const method = url.split("/").at(-1);
  const body = JSON.parse(init.body);
  const message = { message_id: 1, chat: { id: 12345, type: "private" } };
  const ok = (result) => Response.json({ ok: true, result });
  console.log(method);
  if (method === "sendMessage") {
    assert.equal(body.chat_id, "12345");
    callback = { id: "q", from: { id: 12345, is_bot: false }, message, data: body.reply_markup.inline_keyboard[0][0].callback_data };
    return ok(message);
  }
  if (method === "getUpdates") {
    if (!callback) return ok([]);
    const update = { update_id: 1, callback_query: callback };
    callback = undefined;
    return ok([update]);
  }
  return ok(true);
};
