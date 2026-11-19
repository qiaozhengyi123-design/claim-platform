param(
    [string]$WindowTitle,
    [string]$Action = 'list',
    [string]$AutomationId,
    [string]$Name,
    [string]$Value,
    [long]$WindowHandle = 0
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Write-Result($data) {
    $data | ConvertTo-Json -Compress -Depth 6
}

try {
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $window = $null
    $windowProcessId = 0
    $windowClassName = ''
    if ($WindowHandle -gt 0) {
        $window = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$WindowHandle)
        if ($window) {
            $windowProcessId = $window.Current.ProcessId
            $windowClassName = $window.Current.ClassName
            if (-not (Get-Process -Id $windowProcessId -ErrorAction SilentlyContinue)) {
                Write-Result @{ ok = $false; error = "window process is not running: $windowProcessId" }
                exit 1
            }
        }
    } else {
        $windowCondition = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::NameProperty,
            $WindowTitle
        )
        $matches = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $windowCondition)
        $best = $null
        $bestCount = -1
        foreach ($candidate in $matches) {
            $candidatePid = $candidate.Current.ProcessId
            if (-not (Get-Process -Id $candidatePid -ErrorAction SilentlyContinue)) { continue }
            $candidateCount = $candidate.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition).Count
            if ($candidateCount -gt $bestCount) {
                $best = $candidate
                $bestCount = $candidateCount
                $windowProcessId = $candidatePid
                $windowClassName = $candidate.Current.ClassName
            }
        }
        $window = $best
    }
    if (-not $window) {
        Write-Result @{ ok = $false; error = "window not found: $WindowTitle" }
        exit 1
    }

    try {
        $windowPattern = $window.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern)
        $windowPattern.SetWindowVisualState([System.Windows.Automation.WindowVisualState]::Normal)
        Start-Sleep -Milliseconds 400
    } catch { }

    if ($Action -eq 'list') {
        $all = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
        $items = @()
        foreach ($item in $all) {
            $itemName = $item.Current.Name
            $itemType = $item.Current.ControlType.ProgrammaticName
            if ($itemName -or $item.Current.AutomationId) {
                $items += [ordered]@{ type = $itemType; name = $itemName; automationId = $item.Current.AutomationId }
            }
            if ($items.Count -ge 120) { break }
        }
        Write-Result @{ ok = $true; action = 'list'; count = $items.Count; processId = $windowProcessId; className = $windowClassName; items = $items }
        exit 0
    }

    $condition = $null
    if ($AutomationId) {
        $condition = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::AutomationIdProperty,
            $AutomationId
        )
    } elseif ($Name) {
        $condition = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::NameProperty,
            $Name
        )
    } else {
        Write-Result @{ ok = $false; error = 'AutomationId or Name required' }
        exit 1
    }

    $element = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
    if (-not $element) {
        Write-Result @{ ok = $false; error = 'control not found' }
        exit 1
    }

    if ($Action -eq 'invoke') {
        $invoked = $false
        try {
            $pattern = $element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
            $pattern.Invoke()
            $invoked = $true
        } catch {
            try {
                $legacy = $element.GetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern)
                $legacy.DoDefaultAction()
                $invoked = $true
            } catch {
                try {
                    $toggle = $element.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
                    $toggle.Toggle()
                    $invoked = $true
                } catch { }
            }
        }
        Write-Result @{ ok = $invoked; action = 'invoke'; name = $element.Current.Name; automationId = $element.Current.AutomationId; processId = $windowProcessId; className = $windowClassName }
        if (-not $invoked) { exit 1 }
        exit 0
    }

    if ($Action -eq 'get') {
        $text = $element.Current.Name
        try {
            $valuePattern = $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
            $text = $valuePattern.Current.Value
        } catch { }
        Write-Result @{ ok = $true; action = 'get'; name = $element.Current.Name; automationId = $element.Current.AutomationId; value = $text; processId = $windowProcessId; className = $windowClassName }
        exit 0
    }

    if ($Action -eq 'set') {
        $valuePattern = $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        $valuePattern.SetValue($Value)
        Write-Result @{ ok = $true; action = 'set'; name = $element.Current.Name; automationId = $element.Current.AutomationId; value = $Value; processId = $windowProcessId; className = $windowClassName }
        exit 0
    }

    Write-Result @{ ok = $false; error = "unknown action: $Action" }
    exit 1
} catch {
    Write-Result @{ ok = $false; error = $_.Exception.Message }
    exit 1
}



