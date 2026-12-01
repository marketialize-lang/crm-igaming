# CRM iGaming — relatório pós-instalação. Não imprime credenciais ou valores do .env.
$ErrorActionPreference = 'Continue'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$EnvPath = Join-Path $Root '.env'
$ComposeFile = Join-Path $Root 'infra/docker-compose.yml'
$ReportPath = Join-Path $env:TEMP ("crm-doctor-{0}.txt" -f (Get-Date -Format 'yyyyMMddTHHmmssZ'))
$script:PassCount = 0; $script:WarnCount = 0; $script:FailCount = 0
function Add-Report([string]$Text) { $Text | Tee-Object -FilePath $ReportPath -Append }
function Pass([string]$Text) { $script:PassCount++; Add-Report "PASS  $Text" }
function Warn([string]$Text) { $script:WarnCount++; Add-Report "AVISO $Text" }
function Fail([string]$Text) { $script:FailCount++; Add-Report "FALHA $Text" }
function Get-EnvValue([string]$Name) {
  if (!(Test-Path $EnvPath)) { return '' }
  $line = Get-Content $EnvPath | Where-Object { $_ -match "^$([regex]::Escape($Name))=" } | Select-Object -First 1
  if ($null -eq $line) { return '' }
  return $line.Substring($Name.Length + 1)
}
function Invoke-CurlCode([string[]]$Arguments) {
  $result = & curl.exe @Arguments 2>$null
  if ($LASTEXITCODE -ne 0 -and -not $result) { return '' }
  return ($result | Select-Object -Last 1).ToString().Trim()
}

@("CRM iGaming — diagnóstico seguro", "Data UTC: $([DateTime]::UtcNow.ToString('o'))", '') | Set-Content -Path $ReportPath -Encoding utf8
if (!(Test-Path $EnvPath)) { Fail '.env não encontrado; execute infra/install.sh no WSL2'; Add-Report "Resumo: $PassCount PASS, $WarnCount AVISO, $FailCount FALHA"; exit 1 }
Push-Location $Root
try {
  & docker compose -f $ComposeFile --env-file $EnvPath version *> $null
  if ($LASTEXITCODE -ne 0) { Fail 'Docker Compose v2 indisponível'; exit 1 }
  & docker compose -f $ComposeFile --env-file $EnvPath exec -T postgres pg_isready -U postgres -d crm *> $null
  if ($LASTEXITCODE -eq 0) { Pass 'PostgreSQL aceita conexões' } else { Fail 'PostgreSQL não está pronto' }
  & docker compose -f $ComposeFile --env-file $EnvPath exec -T redis sh -c 'redis-cli --no-auth-warning -a "$REDIS_PASSWORD" ping 2>/dev/null | grep -q PONG' *> $null
  if ($LASTEXITCODE -eq 0) { Pass 'Redis responde PONG' } else { Fail 'Redis não responde com a senha configurada' }
  $queueKeys = & docker compose -f $ComposeFile --env-file $EnvPath exec -T redis sh -c 'redis-cli --no-auth-warning -a "$REDIS_PASSWORD" --scan --pattern "bull:*" 2>/dev/null | wc -l' 2>$null
  if ($LASTEXITCODE -eq 0) { Pass "Redis/Fila disponível ($($queueKeys.Trim()) chaves BullMQ; zero é normal sem trabalho pendente)" } else { Fail 'Não foi possível consultar as filas BullMQ' }
  & docker compose -f $ComposeFile --env-file $EnvPath exec -T proxy wget -qO- http://127.0.0.1:8081/api/v1/health *> $null
  if ($LASTEXITCODE -eq 0) { Pass 'API e proxy respondem ao health check' } else { Fail 'Health check da API/proxy falhou' }
} finally { Pop-Location }

$base = (Get-EnvValue 'PUBLIC_BASE_URL').TrimEnd('/')
if ($base) {
  $code = Invoke-CurlCode @('-k','-sS','-o','NUL','-w','%{http_code}','--max-time','12',"$base/api/v1/health")
  if ($code -eq '200') { Pass "URL do painel responde (HTTP $code)" } else { Fail "URL do painel não respondeu com HTTP 200 (resultado: $code)" }
  $eventCode = Invoke-CurlCode @('-k','-sS','-o','NUL','-w','%{http_code}','--max-time','12','-X','POST','-H','content-type: application/json','--data-binary','{}',"$base/api/v1/events")
  if ($eventCode -in @('400','401','403')) { Pass "Endpoint de eventos recebeu probe de teste e validou a requisição (HTTP $eventCode; assinatura inválida esperada)" } else { Fail "Endpoint de eventos não confirmou recebimento do probe (HTTP $eventCode)" }
  if ($base.StartsWith('https://')) {
    $tls = Invoke-CurlCode @('-sS','-o','NUL','-w','%{http_code}','--max-time','12',"$base/api/v1/health")
    if ($tls -eq '200') { Pass 'HTTPS válido e serviço público acessível' } else { Fail "HTTPS/certificado falhou (resultado: $tls)" }
  } else { Warn 'HTTPS não configurado: URL atual é HTTP; use Tunnel ou HTTPS para produção' }
} else { Fail 'PUBLIC_BASE_URL não configurada' }

$admin = Get-EnvValue 'BOOTSTRAP_ADMIN_EMAIL'; $password = Get-EnvValue 'BOOTSTRAP_ADMIN_PASSWORD'
if ($admin -and $base) {
  $secure = Read-Host 'Senha atual do administrador para validar a licença' -AsSecureString
  if ($secure.Length -gt 0) { $password = [System.Net.NetworkCredential]::new('', $secure).Password }
  if (!$password) { Warn 'Licença não verificada: informe a senha atual do administrador'; $password = $null }
  $session = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
  if ($password) { try {
    $body = @{ email = $admin; password = $password } | ConvertTo-Json -Compress
    Invoke-RestMethod -Method Post -Uri "$base/api/v1/auth/login" -ContentType 'application/json' -Body $body -WebSession $session -TimeoutSec 12 | Out-Null
    $plan = Invoke-RestMethod -Method Get -Uri "$base/api/v1/plan/status" -WebSession $session -TimeoutSec 12
    if ($plan.licensed -eq $true) { Pass 'Licença validada pelo painel (licenciada)' } else { Warn 'A conta autenticou, mas não há licença ativa; carregue-a em Configurações → Licença' }
  } catch { Warn 'Licença não verificada: autenticação ou leitura do plano indisponível; atualize a senha admin e repita o doctor' }
  $password = $null; $body = $null; $session = $null }
} else { Warn 'Licença não verificada: e-mail admin ou URL ausentes' }

Add-Report "`nResumo: $PassCount PASS, $WarnCount AVISO, $FailCount FALHA"
Write-Output "Relatório sem segredos: $ReportPath"
Write-Output 'Anexe somente esse relatório ao chamado de suporte; nenhum token, senha ou chave foi incluído.'
if ($script:FailCount -gt 0) { exit 1 }
