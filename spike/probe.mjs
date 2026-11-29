#!/usr/bin/env node
/**
 * DeepTutor turn-protocol spike probe.
 *
 * Verifies the wire behaviour the VS Code extension's transport layer depends on:
 * handshake, ordered delivery (`seq`), terminal events, cancel round-trip,
 * ask_user round-trip, and reconnect replay via `subscribe_turn` + `after_seq`.
 *
 * Dependency-free: Node 22+ ships a global WebSocket.
 *
 * Usage:
 *   node spike/probe.mjs                        # one turn, print event timeline
 *   node spike/probe.mjs --cancel-after 2000    # start, then cancel mid-turn
 *   node spike/probe.mjs --after-seq 5 --turn <id>   # replay from a turn
 *   node spike/probe.mjs --reply "42"           # auto-answer ask_user
 *   node spike/probe.mjs --dump events.ndjson   # keep raw events
 */

import { appendFileSync, writeFileSync } from "node:fs";

const PROTOCOL_VERSION = "2.0";

function parseArgs(argv) {
  const args = {
    url: "ws://127.0.0.1:8001/ws",
    capability: "chat",
    message: "Reply with exactly: spike-ok",
    session: "",
    turn: "",
    afterSeq: null,
    cancelAfter: 0,
    reply: null,
    timeout: 120000,
    linger: 0,
    dump: "",
    language: "en",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => argv[++i];
    switch (flag) {
      case "--url": args.url = next(); break;
      case "--capability": args.capability = next(); break;
      case "--message": args.message = next(); break;
      case "--session": args.session = next(); break;
      case "--turn": args.turn = next(); break;
      case "--after-seq": args.afterSeq = Number(next()); break;
      case "--cancel-after": args.cancelAfter = Number(next()); break;
      case "--reply": args.reply = next(); break;
      case "--timeout": args.timeout = Number(next()); break;
      case "--linger": args.linger = Number(next()); break;
      case "--dump": args.dump = next(); break;
      case "--language": args.language = next(); break;
      case "--help": case "-h": printHelp(); process.exit(0); break;
      default:
        console.error(`unknown flag: ${flag}`);
        printHelp();
        process.exit(2);
    }
  }
  return args;
}

function printHelp() {
  console.log(`Usage: node spike/probe.mjs [options]

  --url <ws url>          default ws://127.0.0.1:8001/ws
  --capability <name>     default chat
  --message <text>        user message for the turn
  --session <id>          continue an existing session
  --turn <id>             turn id for --after-seq replay / cancel
  --after-seq <n>         replay a turn from this sequence number
  --cancel-after <ms>     send cancel_turn after N ms
  --reply <text>          auto-answer wait_for_input / ask_user
  --timeout <ms>          give up after N ms (default 120000)
  --linger <ms>           keep the socket open after the terminal event (catches late command_ack)
  --dump <path>           write every raw event as NDJSON
  --language <code>       response language (default en)`);
}

const TERMINAL = new Set(["done"]);
const TERMINAL_STATUS = new Set(["completed", "failed", "cancelled"]);

function brief(event) {
  const parts = [];
  if (event.stage) parts.push(`stage=${event.stage}`);
  if (event.content) {
    const text = String(event.content).replace(/\s+/g, " ").slice(0, 90);
    parts.push(JSON.stringify(text));
  }
  const meta = event.metadata && Object.keys(event.metadata);
  if (meta?.length) parts.push(`meta=[${meta.join(",")}]`);
  return parts.join(" ");
}

function commandId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const events = [];
  let firstSeq = null;
  let duplicates = 0;
  let outOfOrder = 0;
  let lastSeq = -1;
  let turnId = args.turn || "";
  let sessionId = args.session || "";
  let finished = false;
  let cancelSent = false;
  let ackOk = null;
  let terminalStatus = "";
  let terminalErrorCode = "";

  if (args.dump) writeFileSync(args.dump, "");

  const socket = new WebSocket(args.url);
  const started = Date.now();
  const stamp = () => `${String(Date.now() - started).padStart(6)}ms`;

  const finish = (code, note) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    const types = events.reduce((acc, e) => {
      acc[e.type] = (acc[e.type] || 0) + 1;
      return acc;
    }, {});
    console.log("\n=== summary ===");
    console.log(`events:        ${events.length}`);
    console.log(`types:         ${JSON.stringify(types)}`);
    console.log(`first seq:     ${firstSeq}`);
    console.log(`last seq:      ${lastSeq}`);
    console.log(`seq contiguous:${outOfOrder === 0 ? " yes" : ` NO (${outOfOrder} out of order)`}`);
    console.log(`duplicates:    ${duplicates}`);
    console.log(`session_id:    ${sessionId || "(none)"}`);
    console.log(`turn_id:       ${turnId || "(none)"}`);
    if (terminalStatus) console.log(`turn status:   ${terminalStatus}`);
    if (terminalErrorCode) console.log(`error_code:    ${terminalErrorCode}`);
    if (ackOk !== null) console.log(`cancel ack:    ${ackOk ? "accepted" : "rejected"}`);
    if (note) console.log(`note:          ${note}`);
    if (args.linger > 0) {
      console.log(`\nlingering ${args.linger}ms for late (unsequenced) events...`);
      setTimeout(() => {
        try { socket.close(); } catch { /* already closed */ }
        process.exit(code);
      }, args.linger);
      return;
    }
    try { socket.close(); } catch { /* already closed */ }
    process.exit(code);
  };

  const timer = setTimeout(() => finish(3, `timeout after ${args.timeout}ms, no terminal event`), args.timeout);

  const send = (payload) => {
    const line = JSON.stringify({ protocol_version: PROTOCOL_VERSION, ...payload });
    socket.send(line);
    console.log(`${stamp()} -> ${line.length > 160 ? `${line.slice(0, 160)}...` : line}`);
  };

  socket.addEventListener("open", () => {
    console.log(`${stamp()} connected ${args.url}`);
    if (args.afterSeq !== null) {
      if (!turnId) { console.error("--after-seq requires --turn"); process.exit(2); }
      send({ type: "subscribe_turn", turn_id: turnId, after_seq: args.afterSeq });
      return;
    }
    send({
      type: "start_turn",
      capability: args.capability,
      content: args.message,
      language: args.language,
      ...(sessionId ? { session_id: sessionId } : {}),
    });
  });

  socket.addEventListener("error", (event) => {
    console.error(`${stamp()} socket error: ${event?.message || "unknown"}`);
  });

  socket.addEventListener("close", (event) => {
    if (!finished) {
      console.log(`${stamp()} closed code=${event.code} reason=${event.reason || "-"}`);
      finish(4, "connection closed before a terminal event");
    }
  });

  socket.addEventListener("message", (raw) => {
    let event;
    try {
      event = JSON.parse(String(raw.data));
    } catch {
      console.log(`${stamp()} !! non-JSON frame: ${String(raw.data).slice(0, 120)}`);
      return;
    }
    events.push(event);
    if (args.dump) appendFileSync(args.dump, `${JSON.stringify(event)}\n`);

    if (typeof event.turn_id === "string" && event.turn_id) turnId = event.turn_id;
    if (typeof event.session_id === "string" && event.session_id) sessionId = event.session_id;

    if (Number.isInteger(event.seq)) {
      if (firstSeq === null) firstSeq = event.seq;
      if (event.seq === lastSeq) duplicates += 1;
      else if (event.seq < lastSeq) outOfOrder += 1;
      lastSeq = Math.max(lastSeq, event.seq);
    }

    console.log(`${stamp()} <- seq=${event.seq ?? "-"} ${event.type} ${brief(event)}`);

    if (event.metadata?.status) terminalStatus = String(event.metadata.status);
    if (event.metadata?.error_code) terminalErrorCode = String(event.metadata.error_code);

    if (event.type === "command_ack" && event.command_type === "cancel_turn") {
      ackOk = Boolean(event.accepted);
      finish(ackOk ? 0 : 5, ackOk ? "cancel accepted" : `cancel rejected: ${event.error_code}`);
      return;
    }

    if (event.type === "protocol_error") {
      console.log(`   protocol_error ${event.error_code}: ${event.message}`);
    }

    if (event.type === "wait_for_input") {
      if (args.reply === null) {
        console.log("   (waiting for input; pass --reply to answer automatically)");
      } else {
        send({
          type: "submit_user_reply",
          turn_id: turnId,
          text: args.reply,
          command_id: commandId("reply"),
        });
      }
    }

    if (event.type === "active_turn_info") {
      const status = String(event.status || "");
      if (TERMINAL_STATUS.has(status)) finish(0, `active turn already ${status}`);
    }

    if (TERMINAL.has(event.type)) {
      const failed = event.metadata?.status === "failed" || Boolean(event.metadata?.error);
      finish(failed ? 1 : 0, "terminal done");
    }
  });

  if (args.cancelAfter > 0) {
    setTimeout(() => {
      if (finished || cancelSent) return;
      cancelSent = true;
      if (!turnId) { console.log(`${stamp()} cancel skipped: no turn_id yet`); return; }
      console.log(`${stamp()} sending cancel_turn`);
      send({ type: "cancel_turn", turn_id: turnId, command_id: commandId("cancel") });
    }, args.cancelAfter);
  }
}

main().catch((error) => {
  console.error("probe failed:", error);
  process.exit(10);
});
