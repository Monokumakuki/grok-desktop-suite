using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
// Geometry-only helper: no conversation text, credentials or window titles are read.
internal static class WindowFollower {
 [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left,Top,Right,Bottom; }
 [StructLayout(LayoutKind.Sequential)] struct Point { public int X,Y; }
 [StructLayout(LayoutKind.Sequential)] struct Msg { public IntPtr Hwnd;public uint Id;public UIntPtr WParam;public IntPtr LParam;public uint Time;public Point Point;public uint Private; }
 delegate bool EnumProc(IntPtr w,IntPtr data);
 delegate void WinEvent(IntPtr hook,uint ev,IntPtr w,int obj,int child,uint thread,uint time);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p,IntPtr d);
 [DllImport("user32.dll")] static extern bool IsWindow(IntPtr w);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
 [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
 [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w,int attribute,out int value,int size);
 static bool IsCloaked(IntPtr w) {int value;return DwmGetWindowAttribute(w,14,out value,4)==0&&value!=0;}
 [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr w,out Rect r);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w,out Rect r);
 [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr w,ref Point p);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w,out uint pid);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr w,uint cmd);
 [DllImport("user32.dll",EntryPoint="GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr w,int index);
 [DllImport("user32.dll",EntryPoint="SetWindowLongPtrW",SetLastError=true)] static extern IntPtr SetWindowLongPtr(IntPtr w,int index,IntPtr value);
 [DllImport("user32.dll")] static extern short GetAsyncKeyState(int virtualKey);
 [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr w,IntPtr after,int x,int y,int width,int height,uint flags);
 [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
 [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint first,uint last,IntPtr module,WinEvent cb,uint pid,uint tid,uint flags);
 [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr h);
 [DllImport("user32.dll")] static extern bool PeekMessage(out Msg m,IntPtr w,uint first,uint last,uint remove);
 [DllImport("user32.dll")] static extern uint MsgWaitForMultipleObjectsEx(uint count,IntPtr handles,uint milliseconds,uint mask,uint flags);
 [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr w,uint flags);
 [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint period);
 [DllImport("winmm.dll")] static extern uint timeEndPeriod(uint period);
 static bool moving,preciseTimer,hasMoved;
 static readonly Stopwatch motion=Stopwatch.StartNew();
 static void WaitForUpdate(bool held=false) {
  bool fast=held||moving||(hasMoved&&motion.ElapsedMilliseconds<120);
  if(fast&&!preciseTimer)preciseTimer=timeBeginPeriod(1)==0;
  if(!fast&&preciseTimer){timeEndPeriod(1);preciseTimer=false;}
  // WinEvents wake immediately; short polling only bridges gaps during a drag.
  // A held mouse button also uses the 2ms path so button-up is reported promptly.
  MsgWaitForMultipleObjectsEx(0,IntPtr.Zero,fast?2u:32u,0x04FF,4);
 }
 static volatile bool stopping;
 static IntPtr host=IntPtr.Zero,widget=IntPtr.Zero;
 static Rect lastClient;
 static bool positioned;
 static IntPtr boundHost=IntPtr.Zero,originalOwner=IntPtr.Zero;
 static bool ownerSaved;
 static void BindOwner() {
  if(host==boundHost)return;
  if(!ownerSaved){originalOwner=GetWindow(widget,4);ownerSaved=true;}
  // Ownership lets Windows raise both surfaces atomically on host activation.
  // No reparenting: drag coordinates and Electron visibility remain unchanged.
  SetWindowLongPtr(widget,-8,host);
  boundHost=host;
 }
 static bool IsHost(IntPtr w) {
  try {uint pid;Rect r;GetWindowThreadProcessId(w,out pid);
   if(!IsWindow(w)||GetWindow(w,4)!=IntPtr.Zero||!GetClientRect(w,out r)||r.Right<300||r.Bottom<150)return false;
   using(var p=Process.GetProcessById((int)pid))return String.Equals(p.ProcessName,"Grok Bot",StringComparison.OrdinalIgnoreCase);
  }catch{return false;}
 }
 static IntPtr FindHost() {
  IntPtr best=IntPtr.Zero;long largest=0;
  EnumWindows(delegate(IntPtr w,IntPtr d){
   if(!IsWindowVisible(w)||!IsHost(w))return true;
   // Chromium keeps oversized helper windows parked off-screen; docking to them drags the widget
   // out of view even though the real chat window is on the desktop. Ignore those entirely.
   if(MonitorFromWindow(w,0)==IntPtr.Zero)return true;
   Rect r;if(!GetClientRect(w,out r))return true;
   long area=(long)r.Right*r.Bottom;if(area>largest){largest=area;best=w;}
   return true;
  },IntPtr.Zero);return best;
 }
 static bool Client(IntPtr w,out Rect r) {
  var p=new Point();r=new Rect();if(w==IntPtr.Zero||IsIconic(w)||IsCloaked(w)||!IsWindowVisible(w)||!GetClientRect(w,out r)||!ClientToScreen(w,ref p))return false;
  r.Right+=p.X;r.Bottom+=p.Y;r.Left=p.X;r.Top=p.Y;return true;
 }
 static string JsonRect(Rect r){return "{\"x\":"+r.Left+",\"y\":"+r.Top+",\"width\":"+(r.Right-r.Left)+",\"height\":"+(r.Bottom-r.Top)+"}";}
 static void Follow() {
  Rect c,w;if(widget==IntPtr.Zero||!Client(host,out c)||!GetWindowRect(widget,out w))return;
  int width=w.Right-w.Left,height=w.Bottom-w.Top;
  if(c.Right-c.Left<width||c.Bottom-c.Top<height)return;
  if(!positioned){
   // JS restores the saved dock; attaching/restarting must not reset it to right.
   lastClient=c;positioned=true;return;
  }
  int dx=c.Left-lastClient.Left,dy=c.Top-lastClient.Top;
  if(dx!=0||dy!=0){SetWindowPos(widget,IntPtr.Zero,w.Left+dx,w.Top+dy,0,0,0x0215);hasMoved=true;motion.Restart();}
  lastClient=c;

 }
 static void Main(string[] args) {
  try{if(!SetProcessDpiAwarenessContext(new IntPtr(-4)))SetProcessDPIAware();}catch{SetProcessDPIAware();}
  if(args.Length==1&&args[0]=="--probe"){Rect c;var h=FindHost();Console.WriteLine("{\"hostId\":\""+h.ToInt64()+"\",\"bounds\":"+(Client(h,out c)?JsonRect(c):"null")+"}");return;}
  int parentId;long handle;if(args.Length<2||!Int32.TryParse(args[0],out parentId)||!Int64.TryParse(args[1],out handle))return;
  widget=new IntPtr(handle);
  new Thread(delegate(){try{Console.ReadLine();}catch{}stopping=true;}){IsBackground=true}.Start();
  WinEvent moved=delegate(IntPtr hook,uint ev,IntPtr w,int obj,int child,uint thread,uint time){
   if(w!=host||obj!=0)return;
   if(ev==10)moving=true;
   if(ev==11){moving=false;hasMoved=true;motion.Restart();}
   Follow();
  };
  IntPtr locationHook=SetWinEventHook(0x800B,0x800B,IntPtr.Zero,moved,0,0,0);
  IntPtr dragHook=SetWinEventHook(10,11,IntPtr.Zero,moved,0,0,0);
  try{using(var parent=Process.GetProcessById(parentId)){
   host=FindHost();
   string previous=null;var heartbeat=Stopwatch.StartNew();var scan=Stopwatch.StartNew();var metadata=Stopwatch.StartNew();
   bool lastButtonDown=false;
   while(!stopping&&!parent.HasExited&&IsWindow(widget)){
    Msg m;while(PeekMessage(out m,IntPtr.Zero,0,0,1)){}
    Follow();
    bool buttonDown=(GetAsyncKeyState(1)&0x8000)!=0;
    if(previous!=null&&metadata.ElapsedMilliseconds<32&&buttonDown==lastButtonDown){WaitForUpdate(buttonDown);continue;}
    metadata.Restart();
    lastButtonDown=buttonDown;
    IntPtr foreground=GetForegroundWindow();
    if(!IsHost(host)&&scan.ElapsedMilliseconds>1000){var found=FindHost();if(found!=host){host=found;positioned=false;}scan.Restart();}
    Rect c,w;bool available=Client(host,out c);uint foregroundPid;GetWindowThreadProcessId(foreground,out foregroundPid);
    if(!available)moving=false;
    bool fits=available&&GetWindowRect(widget,out w)&&c.Right-c.Left>=w.Right-w.Left&&c.Bottom-c.Top>=w.Bottom-w.Top;
    uint hostPid=0;if(available)GetWindowThreadProcessId(host,out hostPid);
    BindOwner();
    // Show whenever the host is on-screen (not minimized/cloaked). Requiring the pet to
    // "fit" inside the host client caused the widget to stay hidden after a focus switch.
    bool show=available;
    bool hostForeground=available&&(foreground==host||foreground==widget||(hostPid!=0&&foregroundPid==hostPid));
    bool wantTop=false;
    if(available)Follow();
    // Keep a normal window immediately above the host, never above unrelated apps.
    // When the host is foreground, drop NOOWNERZORDER so the pet can be lifted back
    // above Grok Bot after an alt-tab (owned windows otherwise stay stuck behind).
    if((GetWindowLongPtr(widget,-20).ToInt64()&8)!=0)
     SetWindowPos(widget,new IntPtr(-2),0,0,0,0,0x0213);
    if(show) {
     IntPtr aboveHost=GetWindow(host,3);
     if(aboveHost!=widget) {
      if(aboveHost!=IntPtr.Zero&&(GetWindowLongPtr(aboveHost,-20).ToInt64()&8)!=0)aboveHost=IntPtr.Zero;
      uint flags=hostForeground?0x0013u:0x0213u;
      SetWindowPos(widget,aboveHost,0,0,0,0,flags);
     }
    }
    bool behind=false;var nextWindow=GetWindow(foreground,2);for(int i=0;nextWindow!=IntPtr.Zero&&i<2000;i++){if(nextWindow==widget){behind=true;break;}nextWindow=GetWindow(nextWindow,2);}
    string message="{\"buttonDown\":"+(buttonDown?"true":"false")+",\"ownedByHost\":"+(GetWindow(widget,4)==host?"true":"false")+",\"aboveHost\":"+(show&&GetWindow(host,3)==widget?"true":"false")+",\"behindForeground\":"+(behind?"true":"false")+",\"nativeTopmost\":"+((GetWindowLongPtr(widget,-20).ToInt64()&8)!=0?"true":"false")+",\"topmost\":"+(wantTop?"true":"false")+",\"hostForeground\":"+(hostForeground?"true":"false")+",\"foregroundPid\":"+foregroundPid+",\"parentPid\":"+parentId+",\"fits\":"+(fits?"true":"false")+",\"hostId\":\""+host.ToInt64()+"\",\"available\":"+(available?"true":"false")+",\"visible\":"+(show?"true":"false")+",\"bounds\":"+(available?JsonRect(c):"null")+"}";
    if(message!=previous||heartbeat.ElapsedMilliseconds>1000){Console.WriteLine(message);Console.Out.Flush();previous=message;heartbeat.Restart();}
    WaitForUpdate(buttonDown);
   }
  }}catch(Exception e){Console.Error.WriteLine(e.Message);}finally{
   if(locationHook!=IntPtr.Zero)UnhookWinEvent(locationHook);
   if(dragHook!=IntPtr.Zero)UnhookWinEvent(dragHook);
   if(preciseTimer)timeEndPeriod(1);
   GC.KeepAlive(moved);
   if(IsWindow(widget)) {
    if(ownerSaved)SetWindowLongPtr(widget,-8,originalOwner);
    SetWindowPos(widget,new IntPtr(-2),0,0,0,0,0x0213);
   }
  }
 }
}
