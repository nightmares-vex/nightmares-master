
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$evidence=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$docs=[IO.Path]::GetFullPath((Join-Path $evidence '../..'))
$original=Join-Path $docs 'M012.1/evidence/screens'
$new=Join-Path $evidence 'screens'
$dest=Join-Path $evidence 'boards'
[IO.Directory]::CreateDirectory($dest) | Out-Null
$color = { param($value) [Drawing.ColorTranslator]::FromHtml($value) }
$ink=[Drawing.SolidBrush]::new((& $color '#f1ede4'))
$muted=[Drawing.SolidBrush]::new((& $color '#bec4cb'))
$empty=[Drawing.SolidBrush]::new((& $color '#262b32'))
$rule=[Drawing.Pen]::new((& $color '#49515a'),1)
$font=[Drawing.Font]::new('Segoe UI',18,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
$sub=[Drawing.Font]::new('Segoe UI',15,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
$title=[Drawing.Font]::new('Segoe UI',31,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
$viewport=@{
    desktop=@(1440,900); smartphone=@(390,844)
    'tablet-landscape'=@(1280,800); 'tablet-portrait'=@(800,1280)
}

function Write-Board($name,$heading,$size,[string[]]$stages,$rows,$width,[string]$accent) {
    $gap=14; $pad=24; $header=100; $labelHeight=35; $tail=40
    $port=$viewport[$size]
    $height=[int][Math]::Round($width*$port[1]/$port[0])
    $pageWidth=$pad*2+($width+$gap)*$stages.Count-$gap
    $pageHeight=$header+($labelHeight+$height+$gap)*$rows.Count+$tail
    $bitmap=[Drawing.Bitmap]::new($pageWidth,$pageHeight)
    $graphics=[Drawing.Graphics]::FromImage($bitmap)
    $key=[Drawing.SolidBrush]::new((& $color $accent))
    try {
        $graphics.Clear((& $color '#16191e'))
        $graphics.TextRenderingHint=[Drawing.Text.TextRenderingHint]::AntiAliasGridFit
        $graphics.InterpolationMode=[Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.DrawString($heading,$title,$ink,[single]$pad,[single]14)
        $subtitle="Confronto visivo | $($port[0]) × $($port[1]) | Schede e dati sintetici"
        $graphics.DrawString($subtitle,$sub,$muted,[single]$pad,[single]52)
        for ($c=0;$c -lt $stages.Count;$c++) {
            $x=$pad+$c*($width+$gap)
            $graphics.DrawString($stages[$c],$font,$key,[single]$x,[single]77)
        }
        for ($i=0;$i -lt $rows.Count;$i++) {
            $row=$rows[$i]
            $y=$header+$i*($height+$labelHeight+$gap)
            $graphics.DrawString($row.Label,$font,$ink,[single]$pad,[single]($y+6))
            for ($c=0;$c -lt $stages.Count;$c++) {
                $x=$pad+$c*($width+$gap)
                $box=[Drawing.Rectangle]::new($x,$y+$labelHeight,$width,$height)
                $inputPath=$row.Paths[$c]
                if (!$inputPath) {
                    $graphics.FillRectangle($empty,$box)
                    $graphics.DrawString('Funzione assente nel riferimento 1.0.0',$sub,$muted,[single]($x+12),[single]($y+$labelHeight+12))
                } else {
                    $picture=[Drawing.Image]::FromFile("$inputPath-$size.png")
                    try {
                        if ($picture.Width -ne $port[0] -or $picture.Height -ne $port[1]) { throw "Viewport inatteso: $inputPath-$size" }
                        $graphics.DrawImage($picture,$box)
                    } finally { $picture.Dispose() }
                }
                $graphics.DrawRectangle($rule,$box)
            }
        }
        $output=Join-Path $dest "$name.png"
        $bitmap.Save($output,[Drawing.Imaging.ImageFormat]::Png)
        "Tavola $name $pageWidth x $pageHeight"
    } finally { $key.Dispose(); $graphics.Dispose(); $bitmap.Dispose() }
}

function Master-Row($label,$view) {
    @{Label=$label;Paths=@("$original/as-is/master-$view","$original/to-be/master-$view","$new/r1/master-$view")}
}
function Player-Row($label,$view,$baselineView,$previousView,[bool]$historical=$true,[bool]$added=$false) {
    $historicalPath=if($historical){"$new/history/player-$view"}else{''}
    $baseline=if($added){"$new/as-is-addendum/player-$baselineView"}else{"$original/as-is/player-$baselineView"}
    @{Label=$label;Paths=@($historicalPath,$baseline,"$original/to-be/player-$previousView","$new/r1/player-$view")}
}
$m=@('AS-IS 0.8.0 RC','TO-BE M012.1','TO-BE M012.1-R1')
$p=@('Storico 1.0.0','AS-IS 0.8.0 RC','TO-BE M012.1','TO-BE M012.1-R1')
$masterRows=@((Master-Row 'Plancia' 'home'),(Master-Row 'Calendario' 'calendar'))
$playerHomeRow=Player-Row 'Home e accessi personali' 'home' 'home' 'home'
$wounds=Player-Row 'Ferite · M012.1 mostrava Meccaniche' 'wounds' 'wounds' 'mechanics' $true $true
$magic=Player-Row 'Carico Magico · M012.1 mostrava Meccaniche' 'magic' 'mechanics' 'mechanics'
$rituals=Player-Row 'Rituali e feedback' 'rituals' 'rituals' 'rituals' $false

try {
    Write-Board 'master-desktop' 'Master Companion · Desktop' desktop $m $masterRows 550 '#d5c7a6'
    Write-Board 'master-mobile' 'Master Companion · Smartphone' smartphone $m $masterRows 360 '#d5c7a6'
    Write-Board 'player-desktop' 'Player Companion · Desktop' desktop $p @($playerHomeRow,$wounds) 460 '#b8cff2'
    Write-Board 'player-mobile' 'Player Companion · Smartphone' smartphone $p @($playerHomeRow,$rituals) 330 '#b8cff2'
    Write-Board 'player-tablet-landscape' 'Player Companion · Tablet landscape' 'tablet-landscape' $p @($playerHomeRow,$magic) 435 '#b8cff2'
    Write-Board 'player-tablet-portrait' 'Player Companion · Tablet portrait' 'tablet-portrait' $p @($playerHomeRow,$wounds) 390 '#b8cff2'
} finally {
    $ink.Dispose();$muted.Dispose();$empty.Dispose();$rule.Dispose();$font.Dispose();$sub.Dispose();$title.Dispose()
}
