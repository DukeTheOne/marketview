import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const serverScript = resolve(__dirname, '../server.mjs');

function createFrameReader(proc: any) {
  let raw = Buffer.alloc(0);
  const frames: any[] = [];
  const waiters: Array<() => void> = [];

  const drain = () => {
    while (raw.length > 0) {
      const headerEnd = raw.indexOf('\r\n\r\n');
      if (headerEnd === -1) break;
      const header = raw.subarray(0, headerEnd).toString('ascii');
      const match = header.match(/Content-Length:\s*(\d+)/i);
      if (!match?.[1]) {
        raw = raw.subarray(headerEnd + 4);
        continue;
      }
      const len = Number.parseInt(match[1], 10);
      const bodyStart = headerEnd + 4;
      if (raw.length < bodyStart + len) break;
      const body = raw.subarray(bodyStart, bodyStart + len).toString('utf-8');
      raw = raw.subarray(bodyStart + len);
      frames.push(JSON.parse(body));
      while (waiters.length > 0) {
        const wake = waiters.shift();
        wake?.();
      }
    }
  };

  proc.stdout.on('data', (chunk: Buffer) => {
    raw = Buffer.concat([raw, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf-8')]);
    drain();
  });

  return {
    frames,
    async nextFrame(timeoutMs = 3000): Promise<any> {
      const startIndex = frames.length;
      if (frames.length > startIndex) {
        return frames[startIndex];
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error('Timed out waiting for MCP JSON-RPC response frame'));
        }, timeoutMs);
        const check = () => {
          if (frames.length > startIndex) {
            clearTimeout(timer);
            resolve(frames[startIndex]);
          } else {
            waiters.push(check);
          }
        };
        waiters.push(check);
      });
    },
    async waitForCount(expectedCount: number, timeoutMs = 3000): Promise<any[]> {
      if (frames.length >= expectedCount) {
        return frames;
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for ${expectedCount} MCP frames (got ${frames.length})`));
        }, timeoutMs);
        const check = () => {
          if (frames.length >= expectedCount) {
            clearTimeout(timer);
            resolve(frames);
          } else {
            waiters.push(check);
          }
        };
        waiters.push(check);
      });
    },
  };
}

function sendJsonRpc(proc: any, msg: any): Promise<any> {
  return new Promise((resolve, reject) => {
    const raw = JSON.stringify(msg);
    const packet = `Content-Length: ${Buffer.byteLength(raw, 'utf-8')}\r\n\r\n${raw}`;
    let outBuf = Buffer.alloc(0);

    const timer = setTimeout(() => {
      proc.stdout.off('data', onData);
      reject(new Error('Timed out waiting for MCP JSON-RPC response'));
    }, 3000);

    const onData = (data: Buffer) => {
      outBuf = Buffer.concat([outBuf, Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf-8')]);
      const headerEnd = outBuf.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      const header = outBuf.subarray(0, headerEnd).toString('ascii');
      const match = header.match(/Content-Length:\s*(\d+)/i);
      const bodyStart = headerEnd + 4;
      if (!match?.[1]) return;
      const len = Number.parseInt(match[1], 10);
      if (outBuf.length < bodyStart + len) return;
      const body = outBuf.subarray(bodyStart, bodyStart + len).toString('utf-8');
      try {
        const parsed = JSON.parse(body);
        clearTimeout(timer);
        proc.stdout.off('data', onData);
        resolve(parsed);
      } catch (e) {
        clearTimeout(timer);
        proc.stdout.off('data', onData);
        reject(e);
      }
    };

    proc.stdout.on('data', onData);
    proc.stdin.write(packet);
  });
}

describe('MarketView Financial Intelligence MCP Server (Stdio Transport)', () => {
  it('implements standard MCP initialize and lists 4 financial intelligence tools', async () => {
    const nodeBin = process.execPath;
    const proc = spawn(nodeBin, [serverScript], { stdio: ['pipe', 'pipe', 'pipe'] });

    try {
      // 1. Initialize
      const initResp = await sendJsonRpc(proc, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          clientInfo: { name: 'antigravity-test-client', version: '2.0' },
        },
      });

      expect(initResp.result.serverInfo.name).toBe('marketview-intelligence-mcp');
      expect(initResp.result.protocolVersion).toBe('2024-11-05');

      // 2. Tools List
      const toolsResp = await sendJsonRpc(proc, {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      });

      const toolNames = toolsResp.result.tools.map((t: any) => t.name);
      expect(toolNames).toContain('get_company_profile');
      expect(toolNames).toContain('get_technical_levels');
      expect(toolNames).toContain('calculate_position_size');
      expect(toolNames).toContain('get_market_sentiment');

      // 3. Tool Call: Position Sizing calculation
      const calcResp = await sendJsonRpc(proc, {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'calculate_position_size',
          arguments: {
            accountSize: 100000,
            riskPercent: 1.0,
            entryPrice: 130.0,
            stopLossPrice: 125.0,
          },
        },
      });

      const parsedCalc = JSON.parse(calcResp.result.content[0].text);
      expect(parsedCalc.riskBudget).toBe('$1000.00 (1% risk)');
      expect(parsedCalc.recommendedQuantity).toBe('200 shares');

      // 4. Tool Call: Company Profile
      const profResp = await sendJsonRpc(proc, {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'get_company_profile',
          arguments: { ticker: 'NVDA' },
        },
      });

      const parsedProf = JSON.parse(profResp.result.content[0].text);
      expect(parsedProf.name).toBe('NVIDIA Corporation');
      expect(parsedProf.peRatio).toBe(58.4);
    } finally {
      proc.kill();
    }
  });

  it('handles multi-byte UTF-8 Content-Length packet with trailing newline and emits exactly 1 response', async () => {
    const nodeBin = process.execPath;
    const proc = spawn(nodeBin, [serverScript], { stdio: ['pipe', 'pipe', 'pipe'] });
    const reader = createFrameReader(proc);

    try {
      const utf8Payload = JSON.stringify({
        jsonrpc: '2.0',
        id: 101,
        method: 'tools/call',
        params: {
          name: 'get_company_profile',
          arguments: {
            ticker: 'NVDA',
            note: 'NVDA — 🚀',
          },
        },
      });
      const byteLength = Buffer.byteLength(utf8Payload, 'utf-8');
      // Verify byte length differs from UTF-16 string length
      expect(byteLength).toBeGreaterThan(utf8Payload.length);

      // Write Content-Length framed packet with a trailing newline (\n)
      proc.stdin.write(`Content-Length: ${byteLength}\r\n\r\n${utf8Payload}\n`);

      await reader.waitForCount(1);
      // Give any competing listener / duplicate parser time to emit if broken
      await new Promise((r) => setTimeout(r, 120));

      expect(reader.frames).toHaveLength(1);
      expect(reader.frames[0].id).toBe(101);
      const profile = JSON.parse(reader.frames[0].result.content[0].text);
      expect(profile.name).toBe('NVIDIA Corporation');

      // Also verify NDJSON framing still works cleanly after a Content-Length packet
      proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 102, method: 'tools/list' })}\n`);
      await reader.waitForCount(2);
      expect(reader.frames).toHaveLength(2);
      expect(reader.frames[1].id).toBe(102);
      expect(Array.isArray(reader.frames[1].result.tools)).toBe(true);
    } finally {
      proc.kill();
    }
  });

  it('computes short-side R-multiple targets and rejects non-positive or NaN position sizing inputs', async () => {
    const nodeBin = process.execPath;
    const proc = spawn(nodeBin, [serverScript], { stdio: ['pipe', 'pipe', 'pipe'] });

    try {
      const shortResp = await sendJsonRpc(proc, {
        jsonrpc: '2.0',
        id: 201,
        method: 'tools/call',
        params: {
          name: 'calculate_position_size',
          arguments: {
            accountSize: 100000,
            riskPercent: 1.0,
            entryPrice: 125,
            stopLossPrice: 130,
          },
        },
      });

      const parsedShort = JSON.parse(shortResp.result.content[0].text);
      expect(parsedShort.side).toBe('SHORT');
      expect(parsedShort.recommendedQuantity).toBe('200 shares');
      expect(parsedShort.rMultipleTargets.twoR_Target).toBe('$115.00 (-8%)');
      expect(parsedShort.rMultipleTargets.threeR_Target).toBe('$110.00 (-12%)');

      const invalidCases = [
        { accountSize: 0, riskPercent: 1, entryPrice: 125, stopLossPrice: 120 },
        { accountSize: 100000, riskPercent: -1, entryPrice: 125, stopLossPrice: 120 },
        { accountSize: 100000, riskPercent: 1, entryPrice: -10, stopLossPrice: 120 },
        { accountSize: 100000, riskPercent: 1, entryPrice: 125, stopLossPrice: 0 },
        { accountSize: 'NaN', riskPercent: 1, entryPrice: 125, stopLossPrice: 120 },
        { accountSize: 100000, riskPercent: 1, entryPrice: null, stopLossPrice: 120 },
      ];

      for (let i = 0; i < invalidCases.length; i += 1) {
        const resp = await sendJsonRpc(proc, {
          jsonrpc: '2.0',
          id: 300 + i,
          method: 'tools/call',
          params: {
            name: 'calculate_position_size',
            arguments: invalidCases[i],
          },
        });
        const parsedErr = JSON.parse(resp.result.content[0].text);
        expect(parsedErr.error).toBe(
          'accountSize, riskPercent, entryPrice, and stopLossPrice must all be finite positive numbers'
        );
      }
    } finally {
      proc.kill();
    }
  });
});
