# Nightly shutdown so Host A does not bill while nobody uses it: deallocate at 02:00, start at 09:00
# Hong Kong time, every day. Reuses the budget-cap Automation account, whose managed identity already has
# Virtual Machine Contributor on the resource group. Disks and the IP keep billing while deallocated.
# After the 09:00 start, containers come back by themselves (`restart: unless-stopped` in compose).

locals {
  schedule_tz   = "Asia/Hong_Kong"
  schedule_next = formatdate("YYYY-MM-DD", timeadd(timestamp(), "24h"))
}

resource "azurerm_automation_runbook" "start_host_a" {
  name                    = "start-host-a"
  location                = azurerm_automation_account.cap.location
  resource_group_name     = azurerm_resource_group.this.name
  automation_account_name = azurerm_automation_account.cap.name
  runbook_type            = "PowerShell72"
  log_progress            = true
  log_verbose             = false
  description             = "Scheduled: starts Host A at 09:00 Hong Kong time."
  tags                    = local.tags

  content = <<-PS
    $ErrorActionPreference = 'Stop'
    Connect-AzAccount -Identity | Out-Null
    Start-AzVM -ResourceGroupName '${azurerm_resource_group.this.name}' -Name '${azurerm_linux_virtual_machine.host_a.name}' | Out-Null
    Write-Output 'host-a started by schedule.'
  PS

  lifecycle {
    # Azure reports PowerShell72 runbooks back as "PowerShell" (see budget.tf).
    ignore_changes = [runbook_type]
  }
}

resource "azurerm_automation_schedule" "stop_nightly" {
  name                    = "host-a-stop-0200"
  resource_group_name     = azurerm_resource_group.this.name
  automation_account_name = azurerm_automation_account.cap.name
  frequency               = "Day"
  interval                = 1
  timezone                = local.schedule_tz
  start_time              = "${local.schedule_next}T02:00:00+08:00"

  lifecycle {
    ignore_changes = [start_time]
  }
}

resource "azurerm_automation_schedule" "start_morning" {
  name                    = "host-a-start-0900"
  resource_group_name     = azurerm_resource_group.this.name
  automation_account_name = azurerm_automation_account.cap.name
  frequency               = "Day"
  interval                = 1
  timezone                = local.schedule_tz
  start_time              = "${local.schedule_next}T09:00:00+08:00"

  lifecycle {
    ignore_changes = [start_time]
  }
}

resource "azurerm_automation_job_schedule" "stop_nightly" {
  resource_group_name     = azurerm_resource_group.this.name
  automation_account_name = azurerm_automation_account.cap.name
  schedule_name           = azurerm_automation_schedule.stop_nightly.name
  runbook_name            = azurerm_automation_runbook.deallocate_host_a.name
}

resource "azurerm_automation_job_schedule" "start_morning" {
  resource_group_name     = azurerm_resource_group.this.name
  automation_account_name = azurerm_automation_account.cap.name
  schedule_name           = azurerm_automation_schedule.start_morning.name
  runbook_name            = azurerm_automation_runbook.start_host_a.name
}
