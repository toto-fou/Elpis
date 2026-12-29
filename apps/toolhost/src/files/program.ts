// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/program.ts — runs a program in the container of an account and gives all it writes. */
import { bacDuCompte, SYSTEM_PATH } from "@elpis/sandbox";

/** What a program may write: more is one that went wrong. */
const OUTPUT_MOST = 64 * 2 ** 20;

export async function runProgram(
  uid: number,
  argv: readonly string[],
  stdin: Buffer,
): Promise<{ code: number; out: Buffer }> {
  const parts: Buffer[] = [];
  let size = 0;
  const stop = new AbortController();
  const onChunk = (stream: string, data: Buffer): void => {
    if (stream !== "stdout" || stop.signal.aborted) return;
    size += data.length;
    if (size > OUTPUT_MOST) stop.abort(new Error(`${argv[0]} writes too much in the sandbox`));
    else parts.push(Buffer.from(data));
  };
  const sandbox = await bacDuCompte(uid);
  const { returncode } = await sandbox.exec(argv, {
    stdin,
    timeoutS: 60,
    env: { PATH: SYSTEM_PATH },
    onChunk,
    signal: stop.signal,
  });
  return { code: returncode, out: Buffer.concat(parts) };
}
