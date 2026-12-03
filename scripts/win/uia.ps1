# UI Automation helpers for checks on the Windows lab machine: press buttons and fill fields of the
# DAD window through its accessibility tree (no keyboard focus or mouse needed).
#   . C:\dadwork\uia.ps1
#   $w = Get-DadWindow $proc.Id
#   Invoke-Named $w 'Save'; Set-Field $w 'baseUrl' 'http://...'; Test-Text $w 'Runtime ready'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$script:UIA = [System.Windows.Automation.AutomationElement]
$script:TS = [System.Windows.Automation.TreeScope]

function Get-DadWindow([int]$procId, [int]$sec = 30) {
  $cond = New-Object System.Windows.Automation.PropertyCondition($UIA::ProcessIdProperty, $procId)
  for ($i = 0; $i -lt $sec * 2; $i++) {
    $w = $UIA::RootElement.FindFirst($TS::Children, $cond)
    if ($w) { return $w }
    Start-Sleep -Milliseconds 500
  }
  throw "no window for process $procId"
}

function Find-Named($w, [string]$name, [int]$sec = 10) {
  $cond = New-Object System.Windows.Automation.PropertyCondition($UIA::NameProperty, $name)
  for ($i = 0; $i -lt $sec * 4; $i++) {
    $e = $w.FindFirst($TS::Descendants, $cond)
    if ($e) { return $e }
    Start-Sleep -Milliseconds 250
  }
  throw "element not found: $name"
}

# The first element with that name (or automation id) that supports the pattern; labels and text
# nodes with the same name are skipped.
function Find-WithPattern($w, $prop, [string]$value, $pattern, [int]$sec = 10) {
  $cond = New-Object System.Windows.Automation.PropertyCondition($prop, $value)
  for ($i = 0; $i -lt $sec * 4; $i++) {
    foreach ($e in $w.FindAll($TS::Descendants, $cond)) {
      $pat = $null
      if ($e.TryGetCurrentPattern($pattern, [ref]$pat)) { return $pat }
    }
    Start-Sleep -Milliseconds 250
  }
  throw "no element $value with $($pattern.ProgrammaticName)"
}

# Buttons support Invoke; tabs (role=tab) support SelectionItem instead.
function Invoke-Named($w, [string]$name) {
  try { (Find-WithPattern $w $UIA::NameProperty $name ([System.Windows.Automation.InvokePattern]::Pattern) 2).Invoke() }
  catch { (Find-WithPattern $w $UIA::NameProperty $name ([System.Windows.Automation.SelectionItemPattern]::Pattern) 2).Select() }
  "invoked: $name"
}

function Set-Field($w, [string]$id, [string]$value) {
  (Find-WithPattern $w $UIA::AutomationIdProperty $id ([System.Windows.Automation.ValuePattern]::Pattern)).SetValue($value)
  "set: $id"
}

function Test-Text($w, [string]$text, [int]$sec = 30) {
  try { $null = Find-Named $w $text $sec; return $true } catch { return $false }
}
