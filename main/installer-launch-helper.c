#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <stdio.h>
#include <wchar.h>

#define HUB_MAX_PATH 32768

static BOOL read_environment(const wchar_t *name, wchar_t *buffer, DWORD capacity) {
  DWORD length = GetEnvironmentVariableW(name, buffer, capacity);
  return length > 0 && length < capacity;
}

static void emit_status(const char *event, DWORD value) {
  HANDLE output = GetStdHandle(STD_OUTPUT_HANDLE);
  if (!output || output == INVALID_HANDLE_VALUE) return;
  char line[128];
  int length = snprintf(line, sizeof(line), "%s %lu\n", event, (unsigned long)value);
  if (length <= 0 || (size_t)length >= sizeof(line)) return;
  DWORD written = 0;
  WriteFile(output, line, (DWORD)length, &written, NULL);
}

int wmain(void) {
  wchar_t installer[HUB_MAX_PATH];
  wchar_t install_directory[HUB_MAX_PATH];
  wchar_t silent_text[16];
  wchar_t parameters[HUB_MAX_PATH];
  installer[0] = L'\0';
  install_directory[0] = L'\0';
  silent_text[0] = L'\0';
  parameters[0] = L'\0';

  if (!read_environment(L"SALAHNEST_HUB_INSTALLER", installer, HUB_MAX_PATH)) {
    emit_status("CONFIG_ERROR", ERROR_INVALID_PARAMETER);
    return 9;
  }
  (void)read_environment(L"SALAHNEST_HUB_INSTALL_DIR", install_directory, HUB_MAX_PATH);
  (void)read_environment(L"SALAHNEST_HUB_SILENT", silent_text, (DWORD)(sizeof(silent_text) / sizeof(silent_text[0])));
  const BOOL silent = _wcsicmp(silent_text, L"1") == 0;

  DWORD attributes = GetFileAttributesW(installer);
  if (attributes == INVALID_FILE_ATTRIBUTES || (attributes & FILE_ATTRIBUTE_DIRECTORY)) {
    emit_status("FILE_ERROR", attributes == INVALID_FILE_ATTRIBUTES ? GetLastError() : ERROR_DIRECTORY);
    return 12;
  }

  if (install_directory[0]) {
    int count = _snwprintf(parameters, HUB_MAX_PATH,
      silent ? L"/S /D=%ls" : L"/D=%ls", install_directory);
    if (count < 0 || count >= HUB_MAX_PATH) {
      emit_status("CONFIG_ERROR", ERROR_INSUFFICIENT_BUFFER);
      return 9;
    }
  } else if (silent) {
    wcscpy_s(parameters, HUB_MAX_PATH, L"/S");
  }

  SHELLEXECUTEINFOW execute = {0};
  execute.cbSize = sizeof(execute);
  execute.fMask = SEE_MASK_NOCLOSEPROCESS;
  execute.lpVerb = L"open";
  execute.lpFile = installer;
  execute.lpParameters = parameters[0] ? parameters : NULL;
  execute.nShow = silent ? SW_HIDE : SW_SHOWNORMAL;

  if (!ShellExecuteExW(&execute)) {
    emit_status("SHELLEXECUTE_ERROR", GetLastError());
    return 10;
  }
  if (!execute.hProcess) {
    emit_status("NO_PROCESS_HANDLE", 0);
    return 11;
  }

  emit_status("STARTED", GetProcessId(execute.hProcess));
  DWORD wait_result = WaitForSingleObject(execute.hProcess, INFINITE);
  if (wait_result != WAIT_OBJECT_0) {
    emit_status("WAIT_ERROR", GetLastError());
    CloseHandle(execute.hProcess);
    return 13;
  }

  DWORD exit_code = 1;
  if (!GetExitCodeProcess(execute.hProcess, &exit_code)) {
    emit_status("WAIT_ERROR", GetLastError());
    CloseHandle(execute.hProcess);
    return 13;
  }
  CloseHandle(execute.hProcess);
  emit_status("INSTALLER_EXIT", exit_code);
  return exit_code == 0 ? 0 : 20;
}
