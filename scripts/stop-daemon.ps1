. (Join-Path $PSScriptRoot 'daemon-common.ps1')
$Daemon = Get-FactoryDaemon
if (!$Daemon) { throw 'No verified factory daemon' }
$Health = Get-FactoryHealth -ExpectedId $Daemon.ProcessId
$Tasks = Invoke-RestMethod -Uri ('http://127.0.0.1:' + $PortNumber + '/api/tasks') -TimeoutSec 5
if ($Health.jobs_busy -or ($Tasks | Where-Object { $_.status -in 'running', 'queued' })) { throw 'Factory is busy' }
$Target = Get-Process -Id $Daemon.ProcessId -ErrorAction Stop
if ($Target.Path -ne $Node -or [math]::Abs(($Target.StartTime - $Daemon.CreationDate).TotalMilliseconds) -gt 1) { throw 'Identity changed' }
Stop-Process -InputObject $Target -ErrorAction Stop
if (!$Target.WaitForExit(5000)) { throw 'Service did not stop' }
Remove-Item -LiteralPath $Record
Write-Output 'Factory stopped'
