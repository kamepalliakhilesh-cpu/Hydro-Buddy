# Build a multi-resolution Windows .ico from a square PNG.
# Usage: powershell -ExecutionPolicy Bypass -File scripts/make-icon.ps1
param(
  [string]$Source = "build/icon.png",
  [string]$Destination = "build/icon.ico"
)

Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$srcPath = if ([System.IO.Path]::IsPathRooted($Source)) { $Source } else { Join-Path $root $Source }
$dstPath = if ([System.IO.Path]::IsPathRooted($Destination)) { $Destination } else { Join-Path $root $Destination }

if (-not (Test-Path $srcPath)) {
  throw "Source image not found: $srcPath"
}

$sizes = @(16, 24, 32, 48, 64, 128, 256)
$source = [System.Drawing.Image]::FromFile($srcPath)
$images = New-Object System.Collections.Generic.List[byte[]]

try {
  foreach ($size in $sizes) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($source, 0, 0, $size, $size)
    $g.Dispose()

    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $images.Add($ms.ToArray())
    $ms.Dispose()
    $bmp.Dispose()
  }
} finally {
  $source.Dispose()
}

$stream = [System.IO.File]::Create($dstPath)
$writer = New-Object System.IO.BinaryWriter($stream)
try {
  $writer.Write([UInt16]0)              # reserved
  $writer.Write([UInt16]1)              # type: icon
  $writer.Write([UInt16]$sizes.Count)   # image count

  $offset = 6 + (16 * $sizes.Count)
  for ($i = 0; $i -lt $sizes.Count; $i++) {
    $size = $sizes[$i]
    $dimension = if ($size -ge 256) { 0 } else { $size }
    $writer.Write([Byte]$dimension)     # width
    $writer.Write([Byte]$dimension)     # height
    $writer.Write([Byte]0)              # palette count
    $writer.Write([Byte]0)              # reserved
    $writer.Write([UInt16]1)            # color planes
    $writer.Write([UInt16]32)           # bits per pixel
    $writer.Write([UInt32]$images[$i].Length)
    $writer.Write([UInt32]$offset)
    $offset += $images[$i].Length
  }

  foreach ($image in $images) {
    $writer.Write($image)
  }
} finally {
  $writer.Flush()
  $writer.Dispose()
  $stream.Dispose()
}

Write-Output "Wrote $dstPath ($([System.IO.FileInfo]::new($dstPath).Length) bytes)"
