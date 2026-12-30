param(
  [string]$ZipPath = "",
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "VECTRA\extension"),
  [switch]$NoOpen
)

$ErrorActionPreference = "Stop"

# VECTRA Windows Installer
# Downloads (or uses a local) VECTRA zip, extracts it into a permanent folder
# so Chrome updates work in place, copies the folder path to your clipboard,
# and opens chrome://extensions.
#
# Note: Google Chrome blocks silent auto-install of unpacked/off-store
# extensions (and removed --load-extension from branded Chrome 137+).

$Repo = "HimangshuSharma01/VECTRA"
$TmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("vectra-install-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TmpDir -Force | Out-Null

try {
  $IsUpdate = Test-Path (Join-Path $InstallDir "manifest.json")
  $StageDir = Join-Path $TmpDir "stage"
  New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

  $ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
  $RepoRoot = Split-Path -Parent $ScriptDir

  if (-not $ZipPath) {
    $LocalZip = Get-ChildItem -Path $RepoRoot -Filter "vectra-v*.zip" -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending |
      Select-Object -First 1
    if ($LocalZip) {
      $ZipPath = $LocalZip.FullName
    } elseif (Test-Path (Join-Path $RepoRoot "dist\manifest.json")) {
      Write-Host "Copying built dist\ from $RepoRoot\dist..."
      Copy-Item -Path (Join-Path $RepoRoot "dist\*") -Destination $StageDir -Recurse -Force
    } else {
      Write-Host "Checking latest GitHub release for $Repo..."
      $Release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers @{ "User-Agent" = "VECTRA-Installer" }
      $Asset = $Release.assets | Where-Object { $_.name -like "vectra*.zip" } | Select-Object -First 1
      if (-not $Asset) {
        throw "No VECTRA .zip asset found in the latest GitHub release. Pass -ZipPath <file> or run npm run build && npm run pack."
      }
      $ZipPath = Join-Path $TmpDir "vectra.zip"
      Write-Host "Downloading $($Asset.browser_download_url)..."
      Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $ZipPath -UseBasicParsing
    }
  }

  if ($ZipPath) {
    if (-not (Test-Path $ZipPath)) {
      throw "Zip file not found: $ZipPath"
    }
    Write-Host "Unpacking $ZipPath..."
    Expand-Archive -Path $ZipPath -DestinationPath $StageDir -Force
  }

  Get-ChildItem -Path $StageDir -Recurse -Filter "*.map" -File -ErrorAction SilentlyContinue | Remove-Item -Force

  $PayloadDir = $StageDir
  if (-not (Test-Path (Join-Path $PayloadDir "manifest.json"))) {
    $Found = Get-ChildItem -Path $StageDir -Recurse -Depth 2 -Filter "manifest.json" -File | Select-Object -First 1
    if (-not $Found) {
      throw "Archive does not contain a valid Chrome extension manifest.json."
    }
    $PayloadDir = $Found.DirectoryName
  }

  $Manifest = Get-Content (Join-Path $PayloadDir "manifest.json") -Raw | ConvertFrom-Json
  $Version = $Manifest.version

  $ResolvedInstall = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
  $DriveRoot = [System.IO.Path]::GetPathRoot($ResolvedInstall).TrimEnd('\')
  if (-not $ResolvedInstall -or $ResolvedInstall -eq $DriveRoot) {
    throw "Refusing unsafe install directory: '$InstallDir'"
  }
  if (Test-Path $ResolvedInstall) {
    Remove-Item -Path $ResolvedInstall -Recurse -Force
  }
  New-Item -ItemType Directory -Path $ResolvedInstall -Force | Out-Null
  Copy-Item -Path (Join-Path $PayloadDir "*") -Destination $ResolvedInstall -Recurse -Force

  $Copied = $false
  try {
    Set-Clipboard -Value $InstallDir
    $Copied = $true
  } catch {}

  Write-Host ""
  Write-Host "VECTRA v$Version is ready at:"
  Write-Host "  $InstallDir"
  if ($Copied) {
    Write-Host "  (Folder path copied to your clipboard.)"
  }
  Write-Host ""

  if (-not $NoOpen) {
    $ChromeCandidates = @(
      (Join-Path $env:ProgramFiles "Google\Chrome\Application\chrome.exe"),
      (Join-Path ${env:ProgramFiles(x86)} "Google\Chrome\Application\chrome.exe"),
      (Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe")
    )
    $ChromeExe = $ChromeCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
    if ($ChromeExe) {
      Start-Process -FilePath $ChromeExe -ArgumentList "chrome://extensions"
    }
  }

  if ($IsUpdate) {
    Write-Host "Finish updating in Chrome (1 click):"
    Write-Host "  1. Open chrome://extensions (if it did not open automatically)."
    Write-Host "  2. Click the Reload icon on the VECTRA card."
  } else {
    Write-Host "Finish installing in Chrome (one-time setup):"
    Write-Host "  1. Open chrome://extensions (if it did not open automatically)."
    Write-Host "  2. Turn on Developer mode (top right)."
    Write-Host "  3. Click Load unpacked, paste the path above, and select the folder."
  }
} finally {
  if (Test-Path $TmpDir) {
    Remove-Item -Path $TmpDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
