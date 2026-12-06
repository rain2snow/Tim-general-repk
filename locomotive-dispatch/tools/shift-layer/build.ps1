# Inject the shift layer (shift.css + shift.js) into the built single-file app. PowerShell twin of build.sh.
# Usage (from locomotive-dispatch\):  powershell -ExecutionPolicy Bypass -File tools\shift-layer\build.ps1 [in.html] [out.html]
param(
  [string]$In = (Join-Path $PSScriptRoot '..\..\dist\index.html'),
  [string]$Out = (Join-Path $PSScriptRoot '..\..\dist\dispatch-shift.html')
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
if (-not (Test-Path $In)) { throw "Input not found: $In. Run 'npm run build' first, or pass the built page, e.g. CaptiveFleetDispatch.html." }
$html = [IO.File]::ReadAllText((Resolve-Path $In), $utf8)
if (-not $html.Contains('window.dispatchApp=')) { throw 'Input does not expose window.dispatchApp' }
if ($html.Contains('id="sx-layer-css"')) { throw 'Input already contains the shift layer' }
$css = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'shift.css'), $utf8)
$js = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'shift.js'), $utf8)
$block = "<style id=`"sx-layer-css`">`n" + $css + "</style>`n<script type=`"module`" id=`"sx-layer-js`">`n" + $js + "</script>`n"
$i = $html.IndexOf('</body>')
if ($i -lt 0) { throw 'No </body> in input' }
$lineStart = $html.LastIndexOf("`n", $i) + 1
$result = $html.Substring(0, $lineStart) + $block + $html.Substring($lineStart)
$outDir = Split-Path -Parent ([IO.Path]::GetFullPath($Out))
New-Item -ItemType Directory -Force $outDir | Out-Null
[IO.File]::WriteAllText([IO.Path]::GetFullPath($Out), $result, $utf8)
Write-Host "built $Out ($((Get-Item $Out).Length) bytes)"
