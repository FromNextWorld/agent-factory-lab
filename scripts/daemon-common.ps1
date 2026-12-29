$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Node = if (Test-Path -LiteralPath 'C:\Program Files\nodejs\node.exe') { 'C:\Program Files\nodejs\node.exe' } else { (Get-Command node.exe -ErrorAction Stop).Source }
$Entry = Join-Path $Root 'packages\daemon\server.mjs'
$Data = Join-Path $Root 'data'
$Record = Join-Path $Data 'daemon.pid'
$NodeVer = (& $Node -v).TrimStart('v')
$Parts = $NodeVer.Split('.')
if ([int]$Parts[0] -lt 24 -or ([int]$Parts[0] -eq 24 -and [int]$Parts[1] -lt 11)) { throw ('Expected Node >= 24.11.0, got v' + $NodeVer) }
$PortNumber = if ($env:FACTORY_PORT) { [int]$env:FACTORY_PORT } else { 8790 }
if ($PortNumber -lt 1024 -or $PortNumber -gt 65535) { throw 'Invalid port' }
$BindHosts = if ($env:FACTORY_BIND_HOSTS -and $env:FACTORY_BIND_HOSTS.Trim()) {
    @($env:FACTORY_BIND_HOSTS.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
} else {
    @('127.0.0.1')
}

function Get-FactoryDaemon {
    try {
        if (!(Test-Path -LiteralPath $Record)) { return }
        $Info = Get-Content -LiteralPath $Record -Raw | ConvertFrom-Json
        $Proc = Get-CimInstance Win32_Process -Filter ('ProcessId=' + [int]$Info.id)
        if ($Proc -and $Proc.ExecutablePath -eq $Node -and
            $Proc.CommandLine.Contains('"' + $Entry + '"') -and
            $Proc.CreationDate.ToFileTimeUtc().ToString() -eq $Info.born) { return $Proc }
    } catch { return }
}

function Get-FactoryHealth {
    param([int]$ExpectedId)
    $Listeners = @(Get-NetTCPConnection -LocalPort $PortNumber -State Listen -ErrorAction SilentlyContinue)
    if ($Listeners.Count -lt $BindHosts.Count) { throw 'Expected listeners on all configured bind hosts' }
    foreach ($Address in $BindHosts) {
        if (!($Listeners | Where-Object { $_.LocalAddress -eq $Address -and $_.OwningProcess -eq $ExpectedId })) { throw ('Unexpected listener for ' + $Address) }
        $Health = Invoke-RestMethod -Uri ('http://' + $Address + ':' + $PortNumber + '/api/health') -TimeoutSec 5
        if (!$Health.ok -or !$Health.version) { throw 'Service not healthy' }
    }
    return $Health
}
