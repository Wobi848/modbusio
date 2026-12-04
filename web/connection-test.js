// What Test connection (/api/devices/test) shows, in words: one line for the connect, one for the
// read. No page, no state.

/** The lines of an answer, each `{ ok, key, params }` for `t()`: the connect on TCP, the read. */
export function testLines(answer) {
  const lines = [];
  if (answer.connect) lines.push(connectLine(answer.connect));
  if (answer.read) lines.push(readLine(answer.read));
  return lines;
}

function connectLine(connect) {
  if (connect.ok && connect.open) return { ok: true, key: "conn.alreadyOpen" };
  if (connect.ok) return { ok: true, key: "conn.connectOk", params: { ms: connect.ms } };
  if (connect.code === "refused") return { ok: false, key: "conn.refused" };
  if (connect.code === "timeout") return { ok: false, key: "conn.connectNoAnswer" };
  return { ok: false, key: "conn.connectFailed", params: { code: connect.code, text: connect.text } };
}

function readLine(read) {
  if (read.ok) return { ok: true, key: "conn.readOk", params: { ms: read.ms } };
  if (read.code === "timeout") return { ok: false, key: "conn.readNoAnswer" };
  // an exception is an answer: the device is there, the register asked is not
  if (read.code?.startsWith("exception_")) return { ok: true, key: "conn.readException", params: { code: read.code } };
  return { ok: false, key: "conn.readFailed", params: { code: read.code, text: read.text } };
}
