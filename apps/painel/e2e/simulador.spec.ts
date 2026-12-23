import { expect, test } from '@playwright/test';

// Ponta a ponta de verdade: painel → POST /mensagens → agente (modelo, RAG no Postgres) → painel.
test('simulador: pergunta de frete tem resposta com fonte, e o atendente assume a conversa', async ({ page }) => {
  await page.goto('/simulador');
  await page.getByLabel('Mensagem').fill('Qual o valor mínimo para ter frete grátis?');
  await page.getByRole('button', { name: 'Enviar' }).click();

  const resposta = page.locator('.fala.agente').last();
  await expect(resposta).toContainText('[fonte: frete.md]', { timeout: 120_000 });
  await expect(resposta).toContainText('199');

  // A mesma conversa aparece no painel e o humano consegue assumir e responder.
  await page.getByRole('link', { name: 'Ver esta conversa no painel' }).click();
  await expect(page.getByText('Qual o valor mínimo para ter frete grátis?')).toBeVisible();
  await page.getByRole('button', { name: 'Assumir atendimento' }).click();
  await page.getByLabel('Responder como atendente').fill('Oi, aqui é a Ana, da equipe do ateliê.');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page.locator('.fala.humano')).toContainText('aqui é a Ana');
  await page.getByRole('button', { name: 'Devolver ao agente' }).click();
  await expect(page.getByRole('button', { name: 'Assumir atendimento' })).toBeVisible();
});
