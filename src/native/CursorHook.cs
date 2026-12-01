using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

// After Chromium handles WM_SETCURSOR (which forces an arrow on this unactivated
// transparent window), a WH_CALLWNDPROCRET hook running *inside* the Electron
// process reapplies IDC_HAND. A 16ms timer remains only as a fallback.
// Does not change window styles and always calls CallNextHookEx.
internal static class CursorHook {
  const int WH_MOUSE_LL = 14;
  const int WH_CALLWNDPROCRET = 12;
  const int WM_QUIT = 0x0012;
  const int IDC_ARROW = 32512;
  const int IDC_HAND = 32649;
  const int IDC_SIZEALL = 32646;
  const uint PAGE_READWRITE = 4;
  const uint FILE_MAP_ALL_ACCESS = 0xF001F;
  const string ShmName = "Local\\GrokPetCursorState";

  [StructLayout(LayoutKind.Sequential, Pack = 8)]
  struct Shared {
    public long hwnd;
    public int mode;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct Point { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)]
  struct Msg {
    public IntPtr Hwnd; public uint Id; public UIntPtr WParam; public IntPtr LParam;
    public uint Time; public Point Point; public uint Private;
  }

  delegate IntPtr HookProc(int code, IntPtr wp, IntPtr lp);

  [DllImport("user32.dll", EntryPoint="SetWindowsHookExW")] static extern IntPtr SetMouseHook(int id, HookProc proc, IntPtr mod, uint tid);
  [DllImport("user32.dll", EntryPoint="SetWindowsHookExW")] static extern IntPtr SetWndHook(int id, IntPtr proc, IntPtr mod, uint tid);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wp, IntPtr lp);
  [DllImport("user32.dll")] static extern int GetMessage(out Msg m, IntPtr w, uint first, uint last);
  [DllImport("user32.dll")] static extern bool TranslateMessage(ref Msg m);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref Msg m);
  [DllImport("user32.dll")] static extern bool PostThreadMessage(uint tid, uint msg, IntPtr wp, IntPtr lp);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern IntPtr LoadCursor(IntPtr inst, int id);
  [DllImport("user32.dll")] static extern IntPtr SetCursor(IntPtr cursor);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr w);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(IntPtr name);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll")] static extern void Sleep(uint ms);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateFileMapping(IntPtr file, IntPtr attr, uint prot, uint hi, uint lo, string name);
  [DllImport("kernel32.dll")] static extern IntPtr MapViewOfFile(IntPtr map, uint access, uint hi, uint lo, UIntPtr size);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadLibrary(string path);
  [DllImport("kernel32.dll", CharSet = CharSet.Ansi, ExactSpelling = true)] static extern IntPtr GetProcAddress(IntPtr mod, string name);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool UnmapViewOfFile(IntPtr p);

  static IntPtr widget, hook, wndHook, dll, mapping, view, arrow, hand, move;
  static volatile IntPtr current;
  static volatile bool stopping;
  static uint mainThread;
  static HookProc proc;

  static void WriteMode(int mode) {
    if (view == IntPtr.Zero) return;
    Shared s;
    s.hwnd = widget.ToInt64();
    s.mode = mode;
    Marshal.StructureToPtr(s, view, false);
  }

  static void Apply() {
    IntPtr c = current;
    if (c == IntPtr.Zero || c == arrow) return;
    SetCursor(c);
  }

  static IntPtr OnMouse(int code, IntPtr wp, IntPtr lp) {
    IntPtr next = CallNextHookEx(hook, code, wp, lp);
    if (code >= 0) Apply();
    return next;
  }

  static void HoldCursor() {
    while (!stopping) {
      Apply();
      Sleep(16);
    }
  }

  static void Main(string[] args) {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
    long handle;
    if (args.Length < 1 || !Int64.TryParse(args[0], out handle)) return;
    widget = new IntPtr(handle);
    arrow = LoadCursor(IntPtr.Zero, IDC_ARROW);
    hand = LoadCursor(IntPtr.Zero, IDC_HAND);
    move = LoadCursor(IntPtr.Zero, IDC_SIZEALL);
    current = arrow;

    mapping = CreateFileMapping(new IntPtr(-1), IntPtr.Zero, PAGE_READWRITE, 0, (uint)Marshal.SizeOf(typeof(Shared)), ShmName);
    if (mapping != IntPtr.Zero)
      view = MapViewOfFile(mapping, FILE_MAP_ALL_ACCESS, 0, 0, (UIntPtr)Marshal.SizeOf(typeof(Shared)));
    WriteMode(0);

    string dllPath = Path.Combine(Path.GetDirectoryName(System.Reflection.Assembly.GetExecutingAssembly().Location) ?? "", "GrokCursorHook.dll");
    if (File.Exists(dllPath)) {
      dll = LoadLibrary(dllPath);
      IntPtr export = dll != IntPtr.Zero ? GetProcAddress(dll, "CallWndRetProc") : IntPtr.Zero;
      uint procId;
      uint tid = GetWindowThreadProcessId(widget, out procId);
      if (export != IntPtr.Zero && tid != 0)
        wndHook = SetWndHook(WH_CALLWNDPROCRET, export, dll, tid);
    }

    mainThread = GetCurrentThreadId();
    new Thread(HoldCursor) { IsBackground = true, Name = "hold-cursor" }.Start();
    new Thread(delegate() {
      try {
        string line;
        while ((line = Console.ReadLine()) != null) {
          line = line.Trim().ToLowerInvariant();
          if (line == "quit") break;
          IntPtr next = arrow;
          int mode = 0;
          if (line == "hand" || line == "pointer") { next = hand; mode = 1; }
          else if (line == "grab" || line == "grabbing") { next = move; mode = 2; }
          current = next;
          WriteMode(mode);
          Apply();
        }
      } catch {}
      stopping = true;
      PostThreadMessage(mainThread, (uint)WM_QUIT, IntPtr.Zero, IntPtr.Zero);
    }) { IsBackground = true }.Start();
    proc = OnMouse;
    hook = SetMouseHook(WH_MOUSE_LL, proc, GetModuleHandle(IntPtr.Zero), 0);
    try {
      Msg m;
      while (!stopping && IsWindow(widget) && GetMessage(out m, IntPtr.Zero, 0, 0) > 0) {
        TranslateMessage(ref m);
        DispatchMessage(ref m);
      }
    } finally {
      stopping = true;
      WriteMode(0);
      if (wndHook != IntPtr.Zero) UnhookWindowsHookEx(wndHook);
      if (hook != IntPtr.Zero) UnhookWindowsHookEx(hook);
      if (view != IntPtr.Zero) UnmapViewOfFile(view);
      if (mapping != IntPtr.Zero) CloseHandle(mapping);
      GC.KeepAlive(proc);
    }
  }
}
