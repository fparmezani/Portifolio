# Publicação do Raio-X

O backend usa Supabase por padrão. A URI local do Neon aponta para staging. Nunca envie o arquivo .env local para a Hostinger.

## Conferência

Na pasta tools/backend, com Node 22 ou superior, execute no PowerShell

```powershell
$env:NODE_EXTRA_CA_CERTS = "$env:LOCALAPPDATA\RaioX-Migration\supabase-ca.crt"
node --env-file=.env check-migration.js
```

O script usa o pooler de São Paulo do projeto atual, verifica os IDs de autenticação, as quatro tabelas e as sequências em transações de leitura. Qualquer divergência interrompe a troca. A comparação não sincroniza dados nem valida senhas, funções ou políticas.

## Ordem de publicação

1. Confirmar no hPanel o app Node de api.fernandoparmezani.com.br e a raiz do domínio principal. O arquivo .hostinger/site.json aponta para outro site. Guardar cópia da versão publicada e configuração de ambiente.
2. Publicar o conteúdo de api.zip na raiz do app Node, instalar com npm ci e iniciar com npm start. Preservar as credenciais existentes e usar DB_PROVIDER=supabase. Conferir /health e o retorno 401 de /me/profile sem token.
3. Extrair web-delta.zip na raiz do domínio principal, preservando a pasta tools e todos os arquivos não incluídos. Invalidar cache. Testar login, perfil e saldo antes de trocar o banco.
4. Pausar cadastros, gravações e novos checkouts. Aguardar análises em andamento. Garantir resposta temporária 503 aos webhooks durante a pausa e acompanhar reentregas no Stripe.
5. Fazer backup atualizado. Repetir a auditoria com as gravações suspensas. Se houver diferenças, restaurar uma cópia atualizada em ambiente isolado e repetir a conferência. Nunca somar saldos ou reaplicar bônus.
6. Criar uma branch production no Neon a partir da cópia validada. Usar a URI dessa branch para repetir a auditoria e configurar NEON_DATABASE_URL no app. Não copiar SUPABASE_DB_URL nem a chave administrativa do Neon. Manter as variáveis de Supabase Auth.
7. Ativar DB_PROVIDER=neon, reiniciar e validar login, perfil e saldo. Liberar gravações e conferir os eventos Stripe pendentes por ID de sessão. Monitorar erros, débitos e reembolsos. O Supabase Auth continua criando perfis no banco antigo. Após a troca, o saldo oficial passa a ser o do Neon.

## Retorno

Antes de qualquer gravação no Neon, retornar DB_PROVIDER para supabase e reiniciar. Depois de gravações, pausar as operações e reconciliar perfis, consentimentos, histórico e saldos por UUID e sessão Stripe antes de retornar. Não restaurar uma cópia antiga sobre dados novos.
