$ErrorActionPreference = "Stop"
$bundle = Join-Path $PSScriptRoot "src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis"
$installers = @(Get-ChildItem $bundle -Filter "*-setup.exe")
if ($installers.Count -ne 1) { throw "Expected one Windows installer in $bundle" }
$registries = @(
    "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
)
if (Get-ItemProperty $registries -ErrorAction SilentlyContinue | Where-Object DisplayName -EQ "mc") {
    throw "This machine already has mc installed. Run the installer smoke test in a clean Windows test account or VM."
}
$installer = $installers[0]
$id = [guid]::NewGuid().ToString('N')
$target = Join-Path $env:LOCALAPPDATA "mc-install-test-$id"
$profile = Join-Path $env:TEMP "mc-webview-test-$id"
$env:WEBVIEW2_USER_DATA_FOLDER = $profile
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9223 --remote-debugging-address=127.0.0.1"
$app = $null
try {
    $install = Start-Process $installer.FullName -ArgumentList "/S", "/D=$target" -Wait -PassThru
    if ($install.ExitCode -ne 0) { throw "NSIS setup exited with $($install.ExitCode)" }
    $binary = Get-ChildItem $target -Filter "*.exe" | Where-Object Name -NotMatch "uninstall"
    if (@($binary).Count -ne 1) { throw "Installed executable missing or ambiguous" }
    $app = Start-Process $binary.FullName -PassThru
    function Assert-View([string]$stage) {
        node (Join-Path $PSScriptRoot "smoke-webview.mjs") $stage
        if ($LASTEXITCODE -ne 0 -or $app.HasExited) { throw "Windows UI check failed at $stage" }
    }
    Assert-View "ready"
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class McNativeMenu {
    [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr GetSubMenu(IntPtr menu, int index);
    [DllImport("user32.dll")] public static extern uint GetMenuItemID(IntPtr menu, int index);
    [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr hwnd, uint msg, UIntPtr key, IntPtr data);
}
"@
    $app.Refresh()
    $window = $app.MainWindowHandle
    $menu = [McNativeMenu]::GetSubMenu([McNativeMenu]::GetMenu($window), 0)
    if ($menu -eq [IntPtr]::Zero) { throw "Missing workspace menu on the installed Windows application" }
    function Invoke-MenuItem([int]$index) {
        $item = [McNativeMenu]::GetMenuItemID($menu, $index)
        if ($item -eq [uint32]::MaxValue -or ![McNativeMenu]::PostMessageW($window, 0x0111, [UIntPtr]$item, [IntPtr]::Zero)) {
            throw "Windows rejected workspace menu item $index"
        }
    }
    Invoke-MenuItem 0
    Assert-View "new-page"
    Invoke-MenuItem 1
    Assert-View "search"
} finally {
    if ($app -and !$app.HasExited) {
        $null = $app.CloseMainWindow()
        if (!$app.WaitForExit(10000)) { $app.Kill() }
    }
    $remove = Get-ChildItem $target -Filter "*uninstall*.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($remove) {
        $uninstall = Start-Process $remove.FullName -ArgumentList "/S", "_?=$target" -Wait -PassThru
        if ($uninstall.ExitCode -ne 0) { throw "Uninstall exited with $($uninstall.ExitCode)" }
        if ($binary -and (Test-Path $binary.FullName)) { throw "Uninstaller left the installed application in place" }
    }
    Remove-Item $profile -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item $target -Recurse -Force -ErrorAction SilentlyContinue
}
$hash = (Get-FileHash $installer.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  $($installer.Name)" | Set-Content "$($installer.FullName).sha256" -Encoding ascii
