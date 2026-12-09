$ErrorActionPreference = 'Stop'
$repo = 'georgedias/route_planner'
gh auth status
if ($LASTEXITCODE -ne 0) { throw 'Authenticate GitHub CLI first.' }
$existing = gh api --paginate "repos/$repo/labels?per_page=100" --jq '.[].name'
if ($LASTEXITCODE -ne 0) { throw 'Cannot read existing labels.' }
$labels = @(
    @{ Name = 'security'; Color = 'b60205' }
    @{ Name = 'performance'; Color = '5319e7' }
    @{ Name = 'operations'; Color = '1d76db' }
    @{ Name = 'deployment'; Color = '006b75' }
    @{ Name = 'ui/ux'; Color = 'd4c5f9' }
    @{ Name = 'priority: critical'; Color = 'b60205' }
    @{ Name = 'priority: high'; Color = 'd93f0b' }
    @{ Name = 'priority: medium'; Color = 'fbca04' }
    @{ Name = 'priority: low'; Color = '0e8a16' }
    @{ Name = 'status: triage'; Color = 'ededed' }
    @{ Name = 'status: accepted'; Color = 'ededed' }
    @{ Name = 'status: in progress'; Color = 'ededed' }
    @{ Name = 'status: verification'; Color = 'ededed' }
    @{ Name = 'status: deferred'; Color = 'ededed' }
    @{ Name = 'status: blocked'; Color = 'ededed' }
    @{ Name = 'component: web'; Color = 'c5def5' }
    @{ Name = 'component: api'; Color = 'c5def5' }
    @{ Name = 'component: mapping'; Color = 'c5def5' }
    @{ Name = 'component: oauth'; Color = 'c5def5' }
    @{ Name = 'component: persistence'; Color = 'c5def5' }
    @{ Name = 'component: infrastructure'; Color = 'c5def5' }
)
foreach ($label in $labels) {
    if ($existing -contains $label.Name) { Write-Host "Preserved: $($label.Name)"; continue }
    gh label create $label.Name --color $label.Color --repo $repo
    if ($LASTEXITCODE -ne 0) { throw "Failed to create $($label.Name); rerun after resolving error." }
}
Write-Host 'Label configuration complete.'
