
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$evidence=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$docs=[IO.Path]::GetFullPath((Join-Path $evidence '../..'))
$baseline=Join-Path $docs 'M012.1/evidence/screens/as-is'
$proposal=Join-Path $docs 'M012.1-R1/evidence/screens/r1'
$candidate=Join-Path $evidence 'screens'
$dest=Join-Path $evidence 'boards'
[IO.Directory]::CreateDirectory($dest) | Out-Null
$ink=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#f1ede4'))
$muted=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#bec4cb'))
$accent=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#d5c7a6'))
$rule=[Drawing.Pen]::new([Drawing.ColorTranslator]::FromHtml('#49515a'),1)
$labelFont=[Drawing.Font]::new('Segoe UI',18,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
$sub=[Drawing.Font]::new('Segoe UI',15,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
$title=[Drawing.Font]::new('Segoe UI',31,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
$stages=@('AS-IS 0.8.0 RC','R1 approvata','Runtime M012.2')

function Write-Board($name,$heading,$viewportWidth,$viewportHeight,$width) {
    $gap=14; $pad=24; $header=100; $labelHeight=35; $tail=40
    $height=[int][Math]::Round($width*$viewportHeight/$viewportWidth)
    $rows=@(
        @{Label='Plancia'; Sources=@("$baseline/master-home","$proposal/master-home","$candidate/plancia")},
        @{Label='Calendario'; Sources=@("$baseline/master-calendar","$proposal/master-calendar","$candidate/calendario")}
    )
    $pageWidth=$pad*2+($width+$gap)*$stages.Count-$gap
    $pageHeight=$header+($labelHeight+$height+$gap)*$rows.Count+$tail
    $bitmap=[Drawing.Bitmap]::new($pageWidth,$pageHeight)
    $graphics=[Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.Clear([Drawing.ColorTranslator]::FromHtml('#16191e'))
        $graphics.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
        $graphics.InterpolationMode=[Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.DrawString("Master Companion · $heading",$title,$ink,[single]$pad,[single]14)
        $graphics.DrawString("Confronto visivo | $viewportWidth × $viewportHeight | Dati sintetici",$sub,$muted,[single]$pad,[single]52)
        for ($c=0;$c -lt $stages.Count;$c++) {
            $x=$pad+$c*($width+$gap)
            $graphics.DrawString($stages[$c],$labelFont,$accent,[single]$x,[single]77)
        }
        for ($i=0;$i -lt $rows.Count;$i++) {
            $row=$rows[$i]
            $y=$header+$i*($height+$labelHeight+$gap)
            $graphics.DrawString($row.Label,$labelFont,$ink,[single]$pad,[single]($y+6))
            for ($c=0;$c -lt $stages.Count;$c++) {
                $x=$pad+$c*($width+$gap)
                $box=[Drawing.Rectangle]::new($x,$y+$labelHeight,$width,$height)
                $inputPath=$row.Sources[$c]
                $picture=[Drawing.Image]::FromFile("$inputPath-$name.png")
                try {
                    if ($picture.Width -ne $viewportWidth -or $picture.Height -ne $viewportHeight) { throw "Viewport inatteso: $inputPath-$name" }
                    $graphics.DrawImage($picture,$box)
                } finally { $picture.Dispose() }
                $graphics.DrawRectangle($rule,$box)
            }
        }
        $bitmap.Save((Join-Path $dest "master-$name.png"),[Drawing.Imaging.ImageFormat]::Png)
        "Tavola $name $pageWidth x $pageHeight"
    } finally { $graphics.Dispose(); $bitmap.Dispose() }
}
try {
    Write-Board desktop Desktop 1440 900 550
    Write-Board 'tablet-landscape' 'Tablet Landscape' 1280 800 520
    Write-Board 'tablet-portrait' 'Tablet Portrait' 800 1280 390
    Write-Board smartphone Smartphone 390 844 360
} finally {
    $ink.Dispose();$muted.Dispose();$accent.Dispose();$rule.Dispose();$labelFont.Dispose();$sub.Dispose();$title.Dispose()
}
