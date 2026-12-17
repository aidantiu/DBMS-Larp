#!/usr/bin/env bash
# Host A is off by default (ADR-0024): run this after every use. Needs `az login` with access to the subscription.
# Deallocates Host A so compute billing stops. Plain `shutdown` or `az vm stop` keeps billing.
# Disks and public IP still cost a little; `terraform destroy` removes everything.
set -euo pipefail
RG="${RG:-dbms-capstone}"
VM="${VM:-host-a}"
command -v az >/dev/null || { echo "Azure CLI missing: brew install azure-cli" >&2; exit 1; }
az account show >/dev/null 2>&1 || { echo "Not logged in: run 'az login'" >&2; exit 1; }
[[ -z "${SUBSCRIPTION_ID:-}" ]] || az account set --subscription "$SUBSCRIPTION_ID"
az vm deallocate -g "$RG" -n "$VM"
az vm show -d -g "$RG" -n "$VM" --query '{state:powerState}' -o table
