# Neon Auth e PostgreSQL

O cliente usa Neon Auth com o cliente better-auth/client e o serviço gerenciado do Neon. O servidor valida os JWTs com o emissor e as chaves públicas da mesma branch configurada em NEON_DATABASE_URL. Os endereços públicos das duas branches estão em browser-auth.js. Após editar esse arquivo, execute npm run build:auth e publique também tools/neon-auth.js.

## Contas

O login pelo Google usa o identificador persistente do provedor. No primeiro acesso após a migração, o servidor registra o UUID do Neon em auth.profile_identity, preservando o UUID antigo no perfil, no histórico e nos pagamentos. Nunca associe contas apenas por coincidência de e-mail. Em caso de conflito, verifique a identidade antes de qualquer intervenção.

O esquema neon_auth é gerenciado pelo Neon. A tabela local auth.users contém apenas os UUIDs das contas da aplicação e mantém as chaves estrangeiras. Não a remova. As funções de crédito recebem o UUID do perfil em app.user_id dentro de cada transação.

## Configuração

Use a branch production para o domínio principal e www. O acesso de localhost fica restrito à branch staging. Mantenha a confirmação por código e a revogação de sessões ao redefinir a senha. Os usuários precisam entrar novamente após a troca.

Para testar com Node 22 ou superior, configure a URI de staging no arquivo .env, defina TEST_NEON_STAGING=1 e execute node --env-file=.env --test neon.test.js identity.test.js. Acesse /health e confirme auth igual a neon. Teste também um login Google antigo e confira saldo e histórico.

## Histórico

A transição a partir do Supabase terminou em 31/12/2026. Os scripts usados nela, as migrações SQL e os modelos de e-mail antigos continuam no histórico do Git, até o commit 85a687c. Não restaure uma cópia antiga sobre pagamentos novos.

A estrutura atual do banco está em schema.sql. Atualize esse arquivo sempre que alterar tabelas, funções ou políticas. No plano gratuito atual, o Neon guarda só 6 horas de histórico para restauração, portanto faça um pg_dump antes de mudanças no banco.

Uma reversão de autenticação exige preservar os vínculos criados após a migração, manter o PostgreSQL do Neon e revisar as contas novas. A versão anterior usava outro emissor de JWT. Nunca substitua o conjunto de variáveis da Hostinger por valores mascarados.
