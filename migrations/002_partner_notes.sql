update partners set program_url = 'https://affiliates.ringcentral.com/', note = 'Affiliate program lists $100 per RingEX line sold and $10 per free trial, subject to approval. RingEX rules exclude call center calling.' where slug = 'ringcentral';
update partners set note = note || ' Quo does not allow cold calling.' where slug = 'quo';
