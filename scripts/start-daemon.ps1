. (Join-Path $PSScriptRoot 'daemon-common.ps1')
$Existing = Get-FactoryDaemon
if ($Existing) {
    $Verified = Get-FactoryHealth -ExpectedId $Existing.ProcessId
    Write-Output ('Already online ' + $Verified.version)
    exit 0
}
if (Get-NetTCPConnection -LocalPort $PortNumber -State Listen -ErrorAction SilentlyContinue) { throw 'Port occupied, refusing duplicate start' }
New-Item -ItemType Directory -Force -Path $Data | Out-Null

$Child = Start-Process -FilePath $Node -ArgumentList ('"' + $Entry + '"') -WindowStyle Hidden -WorkingDirectory $Root -PassThru -RedirectStandardOutput (Join-Path $Data 'daemon.log') -RedirectStandardError (Join-Path $Data 'errors.log')
Start-Sleep -Milliseconds 450
if ($Child.HasExited) { throw 'Daemon exited during startup' }
$Proc = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $Child.Id)
@{ id = $Child.Id; born = $Proc.CreationDate.ToFileTimeUtc().ToString() } | ConvertTo-Json | Set-Content -LiteralPath $Record -Encoding ASCII
if (!(Get-FactoryDaemon)) { throw 'Process verification failed' }
for ($Attempt = 0; $Attempt -lt 8; $Attempt++) {
    try { $Health = Get-FactoryHealth -ExpectedId $Child.Id; break }
    catch {
        if ($Child.HasExited -or $Attempt -eq 7) { throw 'Startup health check failed' }
        Start-Sleep -Milliseconds 500
    }
}
if ($Health.pools[0].status -eq 'missing_key') { Write-Output 'Factory online (missing_key)' }
else { Write-Output ('Factory online v' + $Health.version) }
