$ErrorActionPreference = 'Stop'
$listenPort = if ($env:PORT) { [int]$env:PORT } else { 18765 }
if ($listenPort -lt 1 -or $listenPort -gt 65535) { throw 'PORT must be between 1 and 65535.' }
$project = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath (Join-Path $project 'dist\index.html'))) {
    throw 'Missing dist/. Run npm install && npm run build first.'
}
$node = (Get-Command node -CommandType Application -ErrorAction Stop).Source
$taskName = 'RemNote-AI-Queue-Grader'
$script = Join-Path $PSScriptRoot 'serve-dist.cjs'
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$listeners = @(Get-NetTCPConnection -LocalPort $listenPort -State Listen -ErrorAction SilentlyContinue)
if ($listeners.Count -gt 0) {
    # Do not terminate unrelated processes or replace a running service blindly.
    $ids = $listeners | Select-Object -ExpandProperty OwningProcess -Unique
    $info = $ids | ForEach-Object { Get-Process -Id $_ | Select-Object Id, ProcessName, Path }
    throw "Port $listenPort is occupied. Uninstall this task first if it is our service. Processes: $($info | Out-String)"
}
# Encoded PowerShell avoids path quoting issues and hides Node's console window.
$nodeLiteral = $node.Replace("'", "''")
$scriptLiteral = $script.Replace("'", "''")
$command = "`$env:PORT='$listenPort'; & '$nodeLiteral' '$scriptLiteral'"
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $encoded" -WorkingDirectory $project
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -Hidden -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Host "Installed and started. RemNote URL: http://localhost:$listenPort"
