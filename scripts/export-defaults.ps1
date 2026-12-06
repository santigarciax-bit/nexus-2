# Copies your saved AI keys from Windows Credential Manager into src-tauri/defaults.local.json,
# which is built into YOUR local installers as first-run defaults. The file is git-ignored.
# Never share an installer built while that file exists: it contains your keys.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public class CredUtil {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct CRED { public int Flags; public int Type; public string TargetName; public string Comment; public long LastWritten; public int BlobSize; public IntPtr Blob; public int Persist; public int AttrCount; public IntPtr Attrs; public string Alias; public string User; }
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredRead(string t, int type, int flags, out IntPtr p);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr p);
  public static string Read(string target) {
    IntPtr p; if (!CredRead(target, 1, 0, out p)) return null;
    try { var c = (CRED)Marshal.PtrToStructure(p, typeof(CRED)); if (c.BlobSize == 0) return null;
      var b = new byte[c.BlobSize]; Marshal.Copy(c.Blob, b, 0, c.BlobSize);
      // keyring stores UTF-16 text
      return Encoding.Unicode.GetString(b); } finally { CredFree(p); }
  }
}
'@
$out = @{}
foreach ($name in 'nexai','openrouter','custom1','custom2','image') {
  $v = [CredUtil]::Read("$name.nexus-2-desktop")
  if ($v) { $out[$name] = $v.Trim(); Write-Host "found key: $name" } else { Write-Host "no key: $name" }
}
$dest = Join-Path $PSScriptRoot '..\src-tauri\defaults.local.json'
($out | ConvertTo-Json) | Set-Content -Path $dest -Encoding UTF8
Write-Host "Wrote $dest ($($out.Count) keys)."
