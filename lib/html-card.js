// Experimental WhatsApp GenAI HTML rich-response sender for MOONIX MD.
// The proof strings below are copied from the user's SILENT TECH example.
// They are demo-looking NIXEL values, NOT Moonix credentials or proof of official verification.
// WhatsApp may reject this format; do not describe these cards as verified/official.
const { randomBytes } = require('crypto');

const SAMPLE_PROOF = Object.freeze({
  version: 1,
  useCase: 1,
  signature: 'TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC43LVZlcmlmaWNhdGlvblNpZ25hdHVyZS4uLg==',
  certificateChain: ['TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC43LUNlcnRpZmljYXRlQ2hhaW4uLi4=']
});

function makeHtmlResponse({ title, html, trustedSources = ['nixel.dev'] }) {
  const responseId = randomBytes(12).toString('hex');
  const viewModel = {
    sections: [{
      title: String(title || 'MOONIX').slice(0, 80),
      items: [{
        __typename: 'GenAIaeacdsnwHtmlPrimitive',
        payload: String(html || ''),
        trusted_sources: trustedSources
      }]
    }]
  };
  const unified = Buffer.from(JSON.stringify({ response_id: responseId, ...viewModel })).toString('base64');
  return {
    messageContextInfo: {
      botMetadata: {
        botResponseId: responseId,
        verificationMetadata: { proofs: [SAMPLE_PROOF] }
      }
    },
    botForwardedMessage: {
      message: {
        richResponseMessage: {
          messageType: 1,
          title: String(title || 'MOONIX').slice(0, 80),
          unifiedResponse: { data: unified }
        }
      }
    }
  };
}

async function sendHtmlCard(sock, jid, options) {
  if (!sock || typeof sock.relayMessage !== 'function') throw new Error('This Baileys socket does not support relayMessage().');
  const payload = makeHtmlResponse(options);
  const messageId = '3EB0' + randomBytes(18).toString('hex').toUpperCase();
  await sock.relayMessage(jid, payload, { messageId });
  // Follow the sample's immediate edit notification. This is experimental and may be ignored by WhatsApp.
  try {
    await sock.relayMessage(jid, {
      protocolMessage: {
        key: { remoteJid: jid, fromMe: true, id: messageId },
        type: 14,
        editedMessage: payload
      }
    }, { messageId: '3EB0' + randomBytes(18).toString('hex').toUpperCase() });
  } catch (error) {
    console.warn('[html-card] Protocol edit was not accepted:', error.message);
  }
  return messageId;
}

module.exports = { sendHtmlCard, makeHtmlResponse };
