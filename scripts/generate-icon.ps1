# Draws Syllable's icon: three lyric lines set as an S on a rounded tile. The first line has been sung, the second
# is half sung, the third is still to come. Three colourings of the same drawing are written to build\:
#   icon.ico / icon.png              dark tile (the default, and the icon of the program file)
#   icon-light.ico / icon-light.png  light tile
#   icon-green.ico / icon-green.png  green tile
# Sizes up to 40 px are drawn on their own pixel grid (see $snapped); larger ones are scaled down from one large drawing.
Add-Type -AssemblyName System.Drawing

$outputDirectory = Join-Path $PSScriptRoot '..\build'
New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null
$iconSizes = @(16, 20, 24, 32, 40, 48, 64, 128, 256)
$masterScale = 8

# All numbers are in the pixels of a Box x Box picture. Tile: left/top, side, corner radius. Rows: the top of each
# line. Left/Right: where the lines reach. Shift: how far the first line is set in from the left and the last from
# the right. Sung: the sung part of the middle line. Edge: the width of the tile's inner outline.
$design = @{ Box = 256; Tile = 12, 232, 58; Rows = 42, 104, 166; Height = 48; Left = 46; Right = 210; Shift = 48; Sung = 92; Edge = 3 }
$snapped = @{
  16 = @{ Box = 16; Tile = 0, 16, 4; Rows = 2, 6, 10; Height = 3; Left = 2; Right = 14; Shift = 4; Sung = 7; Edge = 1 }
  20 = @{ Box = 20; Tile = 0, 20, 5; Rows = 3, 8, 13; Height = 4; Left = 3; Right = 17; Shift = 4; Sung = 8; Edge = 1 }
  24 = @{ Box = 24; Tile = 1, 22, 5.5; Rows = 4, 10, 16; Height = 4; Left = 4; Right = 20; Shift = 5; Sung = 9; Edge = 1 }
  32 = @{ Box = 32; Tile = 1, 30, 7.5; Rows = 5, 13, 21; Height = 6; Left = 5; Right = 27; Shift = 6; Sung = 12; Edge = 1 }
  40 = @{ Box = 40; Tile = 2, 36, 9; Rows = 6, 16, 26; Height = 8; Left = 7; Right = 33; Shift = 7; Sung = 15; Edge = 1 }
}

# Sung: the lines already sung. Rest: the part of the middle line not sung yet. Next: the line to come.
$variants = @(
  @{ File = 'icon'; TileFrom = '#33473b'; TileTo = '#121a15'; Edge = '#ffffff'; EdgeAlpha = 33; Sung = '#1ed760'; Rest = '#f4f7f5'; Next = '#ffffff'; NextAlpha = 77 }
  @{ File = 'icon-light'; TileFrom = '#ffffff'; TileTo = '#e2e9e5'; Edge = '#0b1f14'; EdgeAlpha = 36; Sung = '#17c556'; Rest = '#18221d'; Next = '#18221d'; NextAlpha = 60 }
  @{ File = 'icon-green'; TileFrom = '#3be27a'; TileTo = '#12b24a'; Edge = ''; EdgeAlpha = 0; Sung = '#06140b'; Rest = '#ffffff'; Next = '#06140b'; NextAlpha = 71 }
)

function Get-Tone([string]$hex, [int]$alpha = 255) {
  return [System.Drawing.Color]::FromArgb($alpha, [System.Drawing.ColorTranslator]::FromHtml($hex))
}

function New-RoundedPath([single]$x, [single]$y, [single]$width, [single]$height, [single]$radius) {
  $path = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $d = [Math]::Min($radius * 2, [Math]::Min($width, $height))
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $width - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $width - $d, $y + $height - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $height - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return , $path
}

function Add-Shape($graphics, $brush, [single]$x, [single]$y, [single]$width, [single]$height, [single]$radius) {
  $path = New-RoundedPath $x $y $width $height $radius
  $graphics.FillPath($brush, $path)
  $path.Dispose()
}

# One picture of $pixels x $pixels drawn from a geometry table.
function New-IconPicture($geometry, $variant, [int]$pixels) {
  $bitmap = [System.Drawing.Bitmap]::new($pixels, $pixels, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
  $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $graphics.Clear([System.Drawing.Color]::Transparent)
  $scale = $pixels / $geometry.Box
  $graphics.ScaleTransform($scale, $scale)

  $origin = [single]$geometry.Tile[0]; $side = [single]$geometry.Tile[1]; $corner = [single]$geometry.Tile[2]
  $ground = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
    [System.Drawing.PointF]::new($origin, $origin), [System.Drawing.PointF]::new($origin + $side, $origin + $side),
    (Get-Tone $variant.TileFrom), (Get-Tone $variant.TileTo))
  Add-Shape $graphics $ground $origin $origin $side $side $corner
  $ground.Dispose()
  if ($variant.Edge) {
    $edge = [single]$geometry.Edge
    $pen = [System.Drawing.Pen]::new((Get-Tone $variant.Edge $variant.EdgeAlpha), $edge)
    $outline = New-RoundedPath ($origin + $edge / 2) ($origin + $edge / 2) ($side - $edge) ($side - $edge) ($corner - $edge / 2)
    $graphics.DrawPath($pen, $outline)
    $outline.Dispose(); $pen.Dispose()
  }

  $height = [single]$geometry.Height; $round = $height / 2
  $left = [single]$geometry.Left; $span = [single]($geometry.Right - $geometry.Left); $shift = [single]$geometry.Shift
  $sung = [System.Drawing.SolidBrush]::new((Get-Tone $variant.Sung))
  $rest = [System.Drawing.SolidBrush]::new((Get-Tone $variant.Rest))
  $next = [System.Drawing.SolidBrush]::new((Get-Tone $variant.Next $variant.NextAlpha))
  Add-Shape $graphics $sung ($left + $shift) $geometry.Rows[0] ($span - $shift) $height $round
  Add-Shape $graphics $rest $left $geometry.Rows[1] $span $height $round
  Add-Shape $graphics $sung $left $geometry.Rows[1] $geometry.Sung $height $round
  Add-Shape $graphics $next $left $geometry.Rows[2] ($span - $shift) $height $round
  $sung.Dispose(); $rest.Dispose(); $next.Dispose()
  $graphics.Dispose()
  return , $bitmap
}

function ConvertTo-PngBytes([System.Drawing.Bitmap]$source, [int]$size) {
  $bitmap = $source
  if ($source.Width -ne $size) {
    $bitmap = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
    $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.DrawImage($source, [System.Drawing.Rectangle]::new(0, 0, $size, $size), 0, 0, $source.Width, $source.Height, [System.Drawing.GraphicsUnit]::Pixel)
    $graphics.Dispose()
  }
  $memory = [System.IO.MemoryStream]::new()
  $bitmap.Save($memory, [System.Drawing.Imaging.ImageFormat]::Png)
  $bytes = $memory.ToArray()
  $memory.Dispose()
  if ($source.Width -ne $size) { $bitmap.Dispose() }
  return , $bytes
}

foreach ($variant in $variants) {
  $master = New-IconPicture $design $variant ($design.Box * $masterScale)
  $frames = foreach ($size in $iconSizes) {
    if ($snapped.ContainsKey($size)) {
      $picture = New-IconPicture $snapped[$size] $variant $size
      $bytes = ConvertTo-PngBytes $picture $size
      $picture.Dispose()
    } else {
      $bytes = ConvertTo-PngBytes $master $size
    }
    [PSCustomObject]@{ Size = $size; Bytes = $bytes }
  }
  $master.Dispose()

  $pngPath = Join-Path $outputDirectory "$($variant.File).png"
  $icoPath = Join-Path $outputDirectory "$($variant.File).ico"
  [System.IO.File]::WriteAllBytes($pngPath, ($frames | Where-Object { $_.Size -eq 256 }).Bytes)

  # ICO supports PNG-compressed frames. Supplying each common DPI size prevents
  # Windows from applying its own visibly jagged one-size-fits-all downsampling.
  $stream = [System.IO.File]::Create($icoPath)
  $writer = [System.IO.BinaryWriter]::new($stream)
  $writer.Write([UInt16]0)
  $writer.Write([UInt16]1)
  $writer.Write([UInt16]$frames.Count)
  $offset = 6 + (16 * $frames.Count)
  foreach ($frame in $frames) {
    $dimension = if ($frame.Size -eq 256) { [byte]0 } else { [byte]$frame.Size }
    $writer.Write($dimension)
    $writer.Write($dimension)
    $writer.Write([byte]0)
    $writer.Write([byte]0)
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]32)
    $writer.Write([UInt32]$frame.Bytes.Length)
    $writer.Write([UInt32]$offset)
    $offset += $frame.Bytes.Length
  }
  foreach ($frame in $frames) { $writer.Write([byte[]]$frame.Bytes) }
  $writer.Dispose()
  $stream.Dispose()
  Write-Host "Generated $icoPath with sizes: $($iconSizes -join ', ')"
}
