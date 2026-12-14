#!/usr/bin/env bash
# Manual override of the schedule in schedule.tf. Needs `az login` with access to the subscription.
# Starts (allocates) Host A. Billing resumes. Then deploy: ssh azureuser@host-a 'cd /opt/dbms && ./infra/host-a/start.sh'
set -euo pipefail
RG="${RG:-dbms-capstone}"
VM="${VM:-host-a}"
command -v az >/dev/null || { echo "Azure CLI missing: brew install azure-cli" >&2; exit 1; }
az account show >/dev/null 2>&1 || { echo "Not logged in: run 'az login'" >&2; exit 1; }
[[ -z "${SUBSCRIPTION_ID:-}" ]] || az account set --subscription "$SUBSCRIPTION_ID"
az vm start -g "$RG" -n "$VM"
az vm show -d -g "$RG" -n "$VM" --query '{state:powerState,publicIp:publicIps}' -o table
