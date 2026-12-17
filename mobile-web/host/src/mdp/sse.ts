/** A small server-sent-events reader: `onEvent(name, data)` per event, `data` parsed as JSON (an event that is not JSON is skipped). */
export function sseReader(onEvent: (event: string, data: any) => void): (chunk: Buffer | string) => void {
  let buf = "";
  return (chunk) => {
    buf += (typeof chunk === "string" ? chunk : chunk.toString("utf8")).replace(/\r\n/g, "\n");
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith(":")) continue;
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (!data.length) continue;
      try { onEvent(event, JSON.parse(data.join("\n"))); } catch { /* not JSON */ }
    }
  };
}
