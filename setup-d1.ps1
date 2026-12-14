# Run manually from PowerShell after reviewing schema.sql.
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    if (-not $env:CLOUDFLARE_ACCOUNT_ID) { throw 'Set CLOUDFLARE_ACCOUNT_ID to the target Cloudflare account first.' }
    $base = 'wrangler.edge.json'
    $target = 'wrangler.production.json'
    function Get-ArgueDatabaseId {
        $response = pnpm exec wrangler d1 list --json --config $base
        if ($LASTEXITCODE -ne 0) { throw 'D1 lookup failed' }
        $databases = ($response -join [Environment]::NewLine) | ConvertFrom-Json
        $matchesFound = @($databases | Where-Object { $_.name -eq 'ai-argue' })
        if ($matchesFound.Count -gt 1) { throw 'Ambiguous D1 name' }
        if ($matchesFound.Count -eq 1) { return ([guid]::Parse($matchesFound[0].uuid)).ToString() }
    }
    $databaseId = Get-ArgueDatabaseId
    if (-not $databaseId) {
        pnpm exec wrangler d1 create ai-argue --config $base --update-config=false
        if ($LASTEXITCODE -ne 0) { throw 'Could not create D1' }
        $databaseId = Get-ArgueDatabaseId
    }
    if (-not $databaseId) { throw 'D1 is not yet visible. Retry after a moment.' }
    $config = Get-Content -LiteralPath $base -Raw | ConvertFrom-Json
    $config | Add-Member -Force -NotePropertyName d1_databases -NotePropertyValue @(@{binding='DB';database_name='ai-argue';database_id=$databaseId})
    $config | Add-Member -Force -NotePropertyName durable_objects -NotePropertyValue @{bindings=@(@{name='ROOMS';class_name='EdgeRoom'})}
    $config | Add-Member -Force -NotePropertyName migrations -NotePropertyValue @(@{tag='edge-v1';new_sqlite_classes=@('EdgeRoom')})
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot $target), ($config | ConvertTo-Json -Depth 12), [Text.UTF8Encoding]::new($false))
    pnpm exec wrangler d1 execute DB --remote --config $target --file=./schema.sql
    if ($LASTEXITCODE -ne 0) { throw 'Schema initialization failed. Deployment stopped.' }
    pnpm exec wrangler d1 execute DB --remote --config $target --command="SELECT key, value, op FROM records LIMIT 0"
    if ($LASTEXITCODE -ne 0) { throw 'Schema verification failed. Deployment stopped.' }
    pnpm run build
    if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
    pnpm exec wrangler deploy --config $target
    if ($LASTEXITCODE -ne 0) { throw 'Deployment failed' }
    for ($i=0; $i -lt 10; $i++) {
        Start-Sleep -Seconds 3
        $health = Invoke-RestMethod -Uri 'https://argue.louissoft.com/api/health'
        if ($health.configured -eq $true) { Write-Host 'D1 and ROOMS bound: https://argue.louissoft.com'; return }
    }
    throw 'Bindings not yet visible. Check /api/health.'
} finally {
    Pop-Location
}
