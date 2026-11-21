$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$comicDir = Split-Path $PSScriptRoot -Parent
$versions = @()
foreach ($log in Get-ChildItem -LiteralPath (Join-Path $comicDir 'logs') -Filter '*.output.txt' | Sort-Object Name) {
    $id = $log.Name.Substring(0, 3)
    $output = (Get-Content -LiteralPath $log.FullName -Raw) -replace '\\+', '/'
    $prompt = Get-Content -LiteralPath (Join-Path $comicDir "logs/$id.prompt.md") -Raw
    $paths = [regex]::Matches($output, 'C:/Users/mwpas/\.codex/generated_images/[\w-]+/[\w.-]+\.png')
    if (!$paths.Count) { continue }
    $source = $paths[$paths.Count - 1].Value
    if (!(Test-Path -LiteralPath $source)) { continue }
    $character = 'image'
    if ($prompt -match 'drawn in full colour: ([^:]+):') { $character = $Matches[1] }
    $name = $id + '_' + ($character.ToLower() -replace '[^a-z0-9]+', '_') + '.png'
    $destination = Join-Path $PSScriptRoot $name
    if (!(Test-Path -LiteralPath $destination)) { Copy-Item -LiteralPath $source -Destination $destination }
    $versions += [pscustomobject]@{id=$id; character=$character; source=$source; file=$name}
}
$restored = @()
foreach ($item in @(@('035','02_character_max_onepass.png'), @('036','02_character_roko_onepass.png'), @('041','02_character_chinese_room_onepass.png'))) {
    $entry = $versions | Where-Object id -EQ $item[0]
    if (!$entry) { throw "Missing cached image for $($item[0])" }
    $destination = Join-Path $comicDir $item[1]
    if (Test-Path -LiteralPath $destination) { continue }
    $image = [System.Drawing.Image]::FromFile((Join-Path $PSScriptRoot $entry.file))
    try {
        if ($image.Width -eq 2400 -and $image.Height -eq 1200) {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot $entry.file) -Destination $destination
        } else {
            $bitmap = [System.Drawing.Bitmap]::new(2400, 1200)
            $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
            try {
                $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.DrawImage($image, 0, 0, 2400, 1200)
                $bitmap.Save($destination, [System.Drawing.Imaging.ImageFormat]::Png)
            } finally { $graphics.Dispose(); $bitmap.Dispose() }
        }
    } finally { $image.Dispose() }
    $check = [System.Drawing.Image]::FromFile($destination)
    try { $restored += [pscustomobject]@{file=$item[1]; fromLog=$item[0]; width=$check.Width; height=$check.Height} } finally { $check.Dispose() }
}
@{versions=$versions; restored=$restored} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'index.json')
Write-Output "Archived $($versions.Count) cached versions"
$restored | Format-Table
