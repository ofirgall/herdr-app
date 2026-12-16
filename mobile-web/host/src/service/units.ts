/** Text of the per-user service definitions. Pure: the same inputs give the same text. */

export const MAC_LABEL = "dev.herdr.mobile";
export const SYSTEMD_UNIT = "herdr-mobile";

export interface ServiceSpec {
  /** argv of the host: runtime, (tsx cli,) cli script, "run". */
  args: string[];
  /** Only the variables worth carrying into the service (HERDR_MOBILE_*, PATH). */
  env: Record<string, string>;
  logPath: string;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function buildPlist(spec: ServiceSpec): string {
  const envKeys = Object.keys(spec.env).sort();
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${MAC_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${spec.args.map((a) => `    <string>${xml(a)}</string>`).join("\n")}
  </array>
${envKeys.length ? `  <key>EnvironmentVariables</key>
  <dict>
${envKeys.map((k) => `    <key>${xml(k)}</key>\n    <string>${xml(spec.env[k]!)}</string>`).join("\n")}
  </dict>
` : ""}  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>StandardOutPath</key>
  <string>${xml(spec.logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(spec.logPath)}</string>
</dict>
</plist>
`;
}

/** A systemd word in double quotes: backslash, quote, % (specifiers) and $ (variables) escaped. */
const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`;

export function buildUnit(spec: ServiceSpec): string {
  const env = Object.keys(spec.env).sort().map((k) => `Environment=${q(`${k}=${spec.env[k]}`)}`);
  return `[Unit]
Description=Herdr mobile web host

[Service]
Type=simple
ExecStart=${spec.args.map(q).join(" ")}
Restart=on-failure
RestartSec=3
${env.length ? env.join("\n") + "\n" : ""}StandardOutput=append:${spec.logPath}
StandardError=append:${spec.logPath}

[Install]
WantedBy=default.target
`;
}
