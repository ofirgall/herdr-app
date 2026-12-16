// Throwaway page for hand-testing on a phone: key -> relay -> SSH -> `hc connect` -> hello reply.
import { loadOrCreateDeviceKey } from "../src/ssh/keys";
import { openHerdrTransport } from "../src/ssh/ssh";

const $ = (id: string) => document.getElementById(id) as HTMLInputElement & HTMLElement;
const logEl = $("log");
const log = (s: string) => {
  logEl.textContent += s + "\n";
};
for (const id of ["relay", "token", "host", "port", "user"]) {
  const v = localStorage.getItem("spike." + id);
  if (v) $(id).value = v;
  $(id).addEventListener("input", () => localStorage.setItem("spike." + id, $(id).value));
}

async function key() {
  const k = await loadOrCreateDeviceKey("spike");
  $("pub").textContent = `${k.publicKeyLine}\n${k.fingerprint}\nprivate key extractable: ${k.cryptoKeyPair.privateKey.extractable}`;
  return k;
}
$("key").addEventListener("click", () => key().catch((e) => log("key error: " + e)));

$("go").addEventListener("click", async () => {
  logEl.textContent = "";
  try {
    const k = await key();
    const machine = {
      id: "spike",
      name: "spike",
      host: $("host").value,
      user: $("user").value,
      port: Number($("port").value) || 22,
      relayUrl: $("relay").value,
      relayToken: $("token").value,
      hostKeyFingerprint: localStorage.getItem("spike.pin." + $("host").value) ?? undefined,
    };
    log("connecting...");
    const { transport, hostKeyFingerprint } = await openHerdrTransport(machine, k, {
      onHostKey: async (fp) => confirm(`Trust host key ${fp}?`),
    });
    localStorage.setItem("spike.pin." + machine.host, hostKeyFingerprint);
    log("host key " + hostKeyFingerprint);
    const dec = new TextDecoder();
    let buf = "";
    let first = false;
    transport.onStderr((b) => log("stderr: " + dec.decode(b)));
    transport.onClose((r) => log("closed: " + r));
    transport.onData((b) => {
      buf += dec.decode(b, { stream: true });
      const nl = buf.indexOf("\n");
      if (!first && nl >= 0) {
        first = true;
        log("first stdout line: " + buf.slice(0, nl));
        transport.close();
      }
    });
    transport.write(new TextEncoder().encode('{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n'));
    log("hello sent");
  } catch (e) {
    log(`${(e as Error).name}: ${(e as Error).message}`);
  }
});
