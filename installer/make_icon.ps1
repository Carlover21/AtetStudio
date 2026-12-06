# Draws the Atet Studio mark (two cabinet doors, a plinth, orange handles on a light tile) into installer\app.ico
# with 16, 32, 48 and 256 px images (PNG inside the ICO). Run once after changing the mark; the result is committed.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$out = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'app.ico'

function New-RoundRect([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = 2 * $r
    $p.AddArc($x, $y, $d, $d, 180, 90); $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90); $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure(); $p
}

function Get-Png([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::Transparent)
    $k = $size / 200.0
    $tile = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(242, 242, 245))
    $ink = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(42, 42, 46))
    $accent = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(224, 138, 46))
    $g.FillPath($tile, (New-RoundRect 0 0 (200 * $k) (200 * $k) (46 * $k)))
    $g.FillPath($ink, (New-RoundRect (40 * $k) (38 * $k) (56 * $k) (104 * $k) (10 * $k)))
    $g.FillPath($ink, (New-RoundRect (104 * $k) (38 * $k) (56 * $k) (104 * $k) (10 * $k)))
    $g.FillPath($ink, (New-RoundRect (40 * $k) (150 * $k) (120 * $k) (14 * $k) (7 * $k)))
    $g.FillPath($accent, (New-RoundRect (84 * $k) (78 * $k) ([Math]::Max(8 * $k, 1.5)) (28 * $k) ([Math]::Max(4 * $k, 0.7))))
    $g.FillPath($accent, (New-RoundRect (108 * $k) (78 * $k) ([Math]::Max(8 * $k, 1.5)) (28 * $k) ([Math]::Max(4 * $k, 0.7))))
    $g.Dispose()
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    , $ms.ToArray()
}

$sizes = 16, 32, 48, 256
$pngs = $sizes | ForEach-Object { , (Get-Png $_) }
$fs = [System.IO.File]::Create($out)
$w = New-Object System.IO.BinaryWriter $fs
$w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $s = $sizes[$i]; $b = if ($s -ge 256) { 0 } else { $s }
    $w.Write([byte]$b); $w.Write([byte]$b); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([UInt16]1); $w.Write([UInt16]32)
    $w.Write([UInt32]$pngs[$i].Length); $w.Write([UInt32]$offset)
    $offset += $pngs[$i].Length
}
foreach ($p in $pngs) { $w.Write($p) }
$w.Close()
Write-Output "OK  $out"
