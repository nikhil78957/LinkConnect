const { spawn } = require('child_process');

// Browser KeyboardEvent.code -> Windows Virtual Key (VK) code + extended flag
const CODE_TO_VK = {
  Backspace: [0x08, false],
  Tab: [0x09, false],
  Enter: [0x0d, false],
  NumpadEnter: [0x0d, true],
  ShiftLeft: [0xa0, false],
  ShiftRight: [0xa1, true],
  ControlLeft: [0xa2, false],
  ControlRight: [0xa3, true],
  AltLeft: [0xa4, false],
  AltRight: [0xa5, true],
  Pause: [0x13, false],
  CapsLock: [0x14, false],
  Escape: [0x1b, false],
  Space: [0x20, false],
  PageUp: [0x21, true],
  PageDown: [0x22, true],
  End: [0x23, true],
  Home: [0x24, true],
  ArrowLeft: [0x25, true],
  ArrowUp: [0x26, true],
  ArrowRight: [0x27, true],
  ArrowDown: [0x28, true],
  PrintScreen: [0x2c, true],
  Insert: [0x2d, true],
  Delete: [0x2e, true],
  MetaLeft: [0x5b, true],
  MetaRight: [0x5c, true],
  ContextMenu: [0x5d, true],
  Semicolon: [0xba, false],
  Equal: [0xbb, false],
  Comma: [0xbc, false],
  Minus: [0xbd, false],
  Period: [0xbe, false],
  Slash: [0xbf, false],
  Backquote: [0xc0, false],
  BracketLeft: [0xdb, false],
  Backslash: [0xdc, false],
  BracketRight: [0xdd, false],
  Quote: [0xde, false],
  NumLock: [0x90, true],
  ScrollLock: [0x91, false],
};

for (let i = 0; i < 26; i++) {
  const ch = String.fromCharCode(65 + i);
  CODE_TO_VK[`Key${ch}`] = [0x41 + i, false];
}
for (let i = 0; i <= 9; i++) {
  CODE_TO_VK[`Digit${i}`] = [0x30 + i, false];
  CODE_TO_VK[`Numpad${i}`] = [0x60 + i, false];
}
for (let i = 1; i <= 12; i++) {
  CODE_TO_VK[`F${i}`] = [0x6f + i, false];
}

const PS_SCRIPT = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class DeskLinkInput {
    [StructLayout(LayoutKind.Sequential)]
    struct INPUT {
        public uint type;
        public INPUTUNION u;
    }

    [StructLayout(LayoutKind.Explicit)]
    struct INPUTUNION {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    static extern int GetSystemMetrics(int nIndex);

    const uint INPUT_MOUSE = 0;
    const uint INPUT_KEYBOARD = 1;
    const uint MOUSEEVENTF_MOVE = 0x0001;
    const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    const uint MOUSEEVENTF_LEFTUP = 0x0004;
    const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    const uint MOUSEEVENTF_WHEEL = 0x0800;
    const uint MOUSEEVENTF_ABSOLUTE = 0x8000;
    const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
    const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    const uint KEYEVENTF_KEYUP = 0x0002;

    public static void Move(double normX, double normY, int dispX, int dispY, int dispW, int dispH) {
        int vx = GetSystemMetrics(76); // SM_XVIRTUALSCREEN
        int vy = GetSystemMetrics(77); // SM_YVIRTUALSCREEN
        int vw = GetSystemMetrics(78); // SM_CXVIRTUALSCREEN
        int vh = GetSystemMetrics(79); // SM_CYVIRTUALSCREEN
        if (vw <= 0) vw = dispW;
        if (vh <= 0) vh = dispH;

        double targetX = dispX + Math.Max(0.0, Math.Min(1.0, normX)) * dispW;
        double targetY = dispY + Math.Max(0.0, Math.Min(1.0, normY)) * dispH;

        int absX = (int)Math.Round(((targetX - vx) * 65535.0) / Math.Max(1, vw - 1));
        int absY = (int)Math.Round(((targetY - vy) * 65535.0) / Math.Max(1, vh - 1));

        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_MOUSE;
        inp[0].u.mi.dx = absX;
        inp[0].u.mi.dy = absY;
        inp[0].u.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
        SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void Button(int btn, bool down) {
        uint flag = 0;
        if (btn == 0) flag = down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP;
        else if (btn == 1) flag = down ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP;
        else if (btn == 2) flag = down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP;
        if (flag == 0) return;

        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_MOUSE;
        inp[0].u.mi.dwFlags = flag;
        SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void Wheel(int delta) {
        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_MOUSE;
        inp[0].u.mi.mouseData = unchecked((uint)delta);
        inp[0].u.mi.dwFlags = MOUSEEVENTF_WHEEL;
        SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void Key(ushort vk, bool down, bool ext) {
        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_KEYBOARD;
        inp[0].u.ki.wVk = vk;
        uint flags = 0;
        if (!down) flags |= KEYEVENTF_KEYUP;
        if (ext) flags |= KEYEVENTF_EXTENDEDKEY;
        inp[0].u.ki.dwFlags = flags;
        SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
    }
}
"@

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $parts = $line.Split(' ')
    switch ($parts[0]) {
        'M' {
            [DeskLinkInput]::Move([double]$parts[1], [double]$parts[2], [int]$parts[3], [int]$parts[4], [int]$parts[5], [int]$parts[6])
        }
        'B' {
            [DeskLinkInput]::Button([int]$parts[1], $parts[2] -eq '1')
        }
        'W' {
            [DeskLinkInput]::Wheel([int]$parts[1])
        }
        'K' {
            [DeskLinkInput]::Key([uint16]$parts[1], $parts[2] -eq '1', $parts[3] -eq '1')
        }
    }
}
`;

class InputInjector {
  constructor() {
    this.proc = null;
  }

  ensureStarted() {
    if (process.platform !== 'win32') return false;
    if (this.proc && !this.proc.killed) return true;

    this.proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
      {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true,
      }
    );

    this.proc.on('exit', () => {
      this.proc = null;
    });

    this.proc.stderr.on('data', (d) => {
      const msg = d.toString().trim();
      if (msg) console.error('[InputInjector]', msg);
    });

    this.proc.stdin.write(PS_SCRIPT + '\n');
    return true;
  }

  sendLine(line) {
    if (!this.ensureStarted()) return;
    try {
      this.proc.stdin.write(line + '\n');
    } catch {
      this.proc = null;
    }
  }

  handleEvent(evt, displayBounds = { x: 0, y: 0, width: 1920, height: 1080 }) {
    if (!evt || !evt.kind) return;
    const { x, y, width, height } = displayBounds;

    if (evt.kind === 'mousemove') {
      this.sendLine(`M ${Number(evt.x).toFixed(5)} ${Number(evt.y).toFixed(5)} ${x} ${y} ${width} ${height}`);
    } else if (evt.kind === 'mousedown' || evt.kind === 'mouseup') {
      if (typeof evt.x === 'number' && typeof evt.y === 'number') {
        this.sendLine(`M ${Number(evt.x).toFixed(5)} ${Number(evt.y).toFixed(5)} ${x} ${y} ${width} ${height}`);
      }
      this.sendLine(`B ${Number(evt.button || 0)} ${evt.kind === 'mousedown' ? 1 : 0}`);
    } else if (evt.kind === 'wheel') {
      // Standard Windows wheel delta is 120 per notch; browser deltaY is positive when scrolling down
      const delta = evt.deltaY > 0 ? -120 : 120;
      this.sendLine(`W ${delta}`);
    } else if (evt.kind === 'keydown' || evt.kind === 'keyup') {
      const mapping = CODE_TO_VK[evt.code];
      if (!mapping) return;
      const [vk, ext] = mapping;
      this.sendLine(`K ${vk} ${evt.kind === 'keydown' ? 1 : 0} ${ext ? 1 : 0}`);
    }
  }

  dispose() {
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
      this.proc = null;
    }
  }
}

module.exports = { InputInjector };
