#include <windows.h>

#pragma pack(push, 8)
typedef struct {
  volatile long long hwnd;
  volatile int mode; /* 0 arrow, 1 hand, 2 grab */
} Shared;
#pragma pack(pop)

#define SHM_NAME L"Local\\GrokPetCursorState"

static Shared* g_shared = NULL;
static HANDLE g_map = NULL;

static int is_widget(HWND target, HWND widget) {
  if (!target || !widget) return 0;
  if (target == widget) return 1;
  if (IsChild(widget, target)) return 1;
  return GetAncestor(target, GA_ROOT) == widget;
}

__declspec(dllexport) LRESULT CALLBACK CallWndRetProc(int code, WPARAM wParam, LPARAM lParam) {
  if (code >= 0 && g_shared && g_shared->mode != 0) {
    CWPRETSTRUCT* s = (CWPRETSTRUCT*)lParam;
    if (s && s->message == WM_SETCURSOR) {
      HWND widget = (HWND)(LONG_PTR)g_shared->hwnd;
      if (is_widget(s->hwnd, widget)) {
        SetCursor(LoadCursor(NULL, g_shared->mode == 2 ? IDC_SIZEALL : IDC_HAND));
      }
    }
  }
  return CallNextHookEx(NULL, code, wParam, lParam);
}

BOOL APIENTRY DllMain(HINSTANCE inst, DWORD reason, LPVOID reserved) {
  (void)inst; (void)reserved;
  if (reason == DLL_PROCESS_ATTACH) {
    DisableThreadLibraryCalls(inst);
    g_map = OpenFileMappingW(FILE_MAP_READ, FALSE, SHM_NAME);
    if (g_map)
      g_shared = (Shared*)MapViewOfFile(g_map, FILE_MAP_READ, 0, 0, sizeof(Shared));
  } else if (reason == DLL_PROCESS_DETACH) {
    if (g_shared) { UnmapViewOfFile((void*)g_shared); g_shared = NULL; }
    if (g_map) { CloseHandle(g_map); g_map = NULL; }
  }
  return TRUE;
}
