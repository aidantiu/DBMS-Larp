# Budget alerts plus a spend cap for the resource group.
#
# Azure budgets only alert; they never stop resources. The cap is built from
# a budget notification -> action group -> Automation runbook that deallocates
# Host A, which stops VM compute billing (disks and the IP keep billing, about
# $0.30 a day). Azure cost data lags by up to a day, so the cap can trip after
# the threshold is already passed. The Azure for Students subscription itself
# is disabled, not charged, when the $100 credit runs out.

resource "azurerm_automation_account" "cap" {
  name                = "dbms-budget-cap"
  location            = var.automation_location
  resource_group_name = azurerm_resource_group.this.name
  sku_name            = "Basic"
  tags                = local.tags

  identity {
    type = "SystemAssigned"
  }
}

resource "azurerm_role_assignment" "cap_vm_contributor" {
  scope                = azurerm_resource_group.this.id
  role_definition_name = "Virtual Machine Contributor"
  principal_id         = azurerm_automation_account.cap.identity[0].principal_id
}

resource "azurerm_automation_runbook" "deallocate_host_a" {
  name                    = "deallocate-host-a"
  location                = azurerm_automation_account.cap.location
  resource_group_name     = azurerm_resource_group.this.name
  automation_account_name = azurerm_automation_account.cap.name
  runbook_type            = "PowerShell72"
  log_progress            = true
  log_verbose             = false
  description             = "Budget cap: deallocates Host A when the resource group budget is spent."
  tags                    = local.tags

  content = <<-PS
    param(
      [object] $WebhookData,
      [bool]   $DryRun = $false
    )
    $ErrorActionPreference = 'Stop'
    Connect-AzAccount -Identity | Out-Null
    $vm = Get-AzVM -ResourceGroupName '${azurerm_resource_group.this.name}' -Name '${azurerm_linux_virtual_machine.host_a.name}' -Status
    $power = ($vm.Statuses | Where-Object Code -like 'PowerState/*').Code
    Write-Output "host-a power state: $power"
    if ($DryRun) { Write-Output 'Dry run: not deallocating.'; return }
    if ($power -ne 'PowerState/deallocated') {
      Stop-AzVM -ResourceGroupName '${azurerm_resource_group.this.name}' -Name '${azurerm_linux_virtual_machine.host_a.name}' -Force | Out-Null
      Write-Output 'host-a deallocated by budget cap.'
    }
  PS

  lifecycle {
    # Azure reports PowerShell72 runbooks back as "PowerShell", which would force a replacement on every plan.
    ignore_changes = [runbook_type]
  }
}

resource "azurerm_automation_webhook" "deallocate_host_a" {
  name                    = "budget-cap"
  resource_group_name     = azurerm_resource_group.this.name
  automation_account_name = azurerm_automation_account.cap.name
  runbook_name            = azurerm_automation_runbook.deallocate_host_a.name
  expiry_time             = "2027-12-31T00:00:00Z"
  enabled                 = true
}

resource "azurerm_monitor_action_group" "budget_cap" {
  name                = "dbms-budget-cap"
  resource_group_name = azurerm_resource_group.this.name
  short_name          = "dbmscap"
  tags                = local.tags

  automation_runbook_receiver {
    name                    = "deallocate-host-a"
    automation_account_id   = azurerm_automation_account.cap.id
    runbook_name            = azurerm_automation_runbook.deallocate_host_a.name
    webhook_resource_id     = azurerm_automation_webhook.deallocate_host_a.id
    is_global_runbook       = false
    service_uri             = azurerm_automation_webhook.deallocate_host_a.uri
    use_common_alert_schema = true
  }
}

resource "azurerm_consumption_budget_resource_group" "this" {
  name              = "dbms-capstone-budget"
  resource_group_id = azurerm_resource_group.this.id
  amount            = var.budget_amount
  time_grain        = "Monthly"

  time_period {
    start_date = var.budget_start_date
  }

  # Email alerts at 25%, 50% and 75% of actual spend.
  dynamic "notification" {
    for_each = [25, 50, 75]
    content {
      enabled        = true
      operator       = "GreaterThanOrEqualTo"
      threshold      = notification.value
      threshold_type = "Actual"
      contact_emails = var.alert_emails
    }
  }

  # Early warning: forecast says the month will exceed the budget.
  notification {
    enabled        = true
    operator       = "GreaterThanOrEqualTo"
    threshold      = 100
    threshold_type = "Forecasted"
    contact_emails = var.alert_emails
  }

  # Cap: actual spend reached the budget -> email and deallocate Host A.
  notification {
    enabled        = true
    operator       = "GreaterThanOrEqualTo"
    threshold      = 100
    threshold_type = "Actual"
    contact_emails = var.alert_emails
    contact_groups = [azurerm_monitor_action_group.budget_cap.id]
  }

  lifecycle {
    ignore_changes = [time_period]
  }
}
