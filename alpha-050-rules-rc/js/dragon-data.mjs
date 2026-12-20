// Corpus autorizzato dal PO in RELEASE-2.0.0-R03, organizzato per stirpe.
// Ogni coppia fonetica usa un attacco e una chiusura attestabili nel corpus della stessa stirpe.
export const dragonBreeds = Object.freeze({
    red: { label: 'Rosso', names: ['Vorthul', 'Drakmar', 'Kryvang', 'Zulfang', 'Mavron', 'Pyrothus', 'Ignarion', 'Flamgar', 'Voltorax', 'Draxxigar'],
        combinations: [['Vor', 'mar'], ['Ignar', 'ax'], ['Pyro', 'gar']],
        appearances: ['Scaglie rosso cupo con riflessi ramati.', 'Cresta segnata da sfumature incandescenti.', 'Corna scure e scaglie dal colore del fuoco.'] },
    blue: { label: 'Blu', names: ['Zalkor', 'Xarnak', 'Thulgar', 'Brakkus', 'Vundarax', 'Strazek', 'Caelvion', 'Vordrakk', 'Xorgaroth', 'Zarghul'],
        combinations: [['Zal', 'gar'], ['Cael', 'nak'], ['Xor', 'rax']],
        appearances: ['Scaglie blu intenso percorse da vene chiare.', 'Corna slanciate e occhi color zaffiro.', 'Cresta blu violacea dal profilo frastagliato.'] },
    black: { label: 'Nero', names: ['Thragun', 'Dreggul', 'Grathor', 'Nargath', 'Umbrylax', 'Umbravex', 'Malrendax', 'Zulrakar', 'Nazthak', 'Khazgurn'],
        combinations: [['Umbra', 'thor'], ['Naz', 'gurn'], ['Mal', 'thak']],
        appearances: ['Scaglie nere opache con riflessi d’ossidiana.', 'Corna arcuate e occhi profondamente incavati.', 'Cresta scura dal contorno irregolare.'] },
    green: { label: 'Verde', names: ['Vornath', 'Kruldan', 'Sylvandros', 'Thalmyros', 'Glacior', 'Velmorak', 'Belmourn', 'Krelmorr', 'Grizzmalor', 'Ulgarion'],
        combinations: [['Sylvan', 'rak'], ['Thal', 'morr'], ['Vel', 'nath']],
        appearances: ['Scaglie verdi con venature simili a foglie.', 'Corna sinuose dal colore della corteccia.', 'Cresta verde scuro e occhi color ambra.'] },
    white: { label: 'Bianco', names: ['Frostarn', 'Cryzarth', 'Skarneth', 'Thamdurok', 'Molthurak', 'Yzrathul', 'Dravokar', 'Zarghul', 'Thazimir', 'Olzareph'],
        combinations: [['Fros', 'neth'], ['Cry', 'mir'], ['Tham', 'reph']],
        appearances: ['Scaglie bianche dai riflessi glaciali.', 'Corna pallide e cresta color neve.', 'Occhi chiari e scaglie simili al ghiaccio opaco.'] },
    gold: { label: 'Oro', names: ['Aeradoth', 'Valtherion', 'Ormyrion', 'Arkathel', 'Solvyr', 'Lysandros', 'Elurax', 'Eryndor', 'Kalmyris'],
        combinations: [['Aera', 'therion'], ['Val', 'myris'], ['Sol', 'dros']],
        appearances: ['Scaglie dorate dai riflessi caldi.', 'Lunghe corna color ambra e occhi luminosi.', 'Cresta elegante dalle sfumature dell’oro antico.'] },
    silver: { label: 'Argento', names: ['Myrindar', 'Zephryal', 'Indurax', 'Iridryn', 'Loravyss', 'Theryndal', 'Olyxion', 'Shalyxen', 'Silmorath'],
        combinations: [['Myr', 'yndal'], ['Zeph', 'rath'], ['Iri', 'xion']],
        appearances: ['Scaglie argentee come metallo levigato.', 'Cresta sottile e occhi color perla.', 'Corna chiare con riflessi azzurri.'] },
    bronze: { label: 'Bronzo', names: ['Quorath', 'Telmorith', 'Halzareth', 'Xelthurion', 'Velkaeros', 'Quelyndor', 'Aerionyx', 'Yzmeril', 'Arzephor', 'Nelvarax'],
        combinations: [['Quor', 'morith'], ['Vel', 'phor'], ['Aeri', 'ndor']],
        appearances: ['Scaglie bronzee screziate di verde.', 'Corna robuste con patina color rame.', 'Cresta bronzea e occhi dai riflessi marini.'] },
    copper: { label: 'Rame', names: ['Zyndrell', 'Vyzareth', 'Zoraelth', 'Kaeryx', 'Thalindor', 'Loravyss', 'Vaeroth', 'Myrindar', 'Skarneth', 'Nyxiar'],
        combinations: [['Zyn', 'roth'], ['Kaer', 'neth'], ['Vae', 'drell']],
        appearances: ['Scaglie color rame con sfumature verdi.', 'Cresta ramata e occhi vivaci.', 'Corna irregolari dai riflessi metallici.'] },
    brass: { label: 'Ottone', names: ['Calzaryon', 'Aetheron', 'Theryndal', 'Thalmyros', 'Veridion', 'Caelvion', 'Arkathel', 'Quelyndor', 'Silmorath'],
        combinations: [['Cal', 'vion'], ['Aeth', 'yndal'], ['Veri', 'rath']],
        appearances: ['Scaglie d’ottone con riflessi color sabbia.', 'Cresta dorata e occhi color miele.', 'Corna lunghe dalle sfumature dell’ottone brunito.'] },
});

export const dragonAges = Object.freeze({
    wyrmling: 'Cucciolo', 'very-young': 'Molto giovane', young: 'Giovane', juvenile: 'Adolescente',
    'young-adult': 'Giovane adulto', adult: 'Adulto', 'mature-adult': 'Adulto maturo',
    old: 'Vecchio', 'very-old': 'Molto vecchio', ancient: 'Antico', wyrm: 'Dragone', 'great-wyrm': 'Grande dragone',
});

export const dragonAlignments = Object.freeze([
    'Legale Buono', 'Neutrale Buono', 'Caotico Buono',
    'Legale Neutrale', 'Neutrale Puro', 'Caotico Neutrale',
    'Legale Malvagio', 'Neutrale Malvagio', 'Caotico Malvagio',
]);

export const dragonNarrative = Object.freeze({
    personality: ['Riflessivo e paziente.', 'Curioso e ironico.', 'Riservato e osservatore.', 'Orgoglioso e cerimonioso.',
        'Prudente e diplomatico.', 'Impulsivo ma attento alle promesse.', 'Metodico e poco incline alle confidenze.'],
    motivation: ['Proteggere il proprio rifugio e ciò che custodisce.', 'Accrescere la propria conoscenza.',
        'Ottenere il riconoscimento dei propri simili.', 'Conservare la libertà di scegliere il proprio destino.',
        'Trovare risposte a un dubbio antico.', 'Difendere un patto che considera importante.'],
    peculiarity: ['Ordina con cura ogni oggetto che raccoglie.', 'Ricorda le voci più facilmente dei volti.',
        'Fa lunghe pause prima di rispondere.', 'Osserva il cielo prima di prendere decisioni.',
        'Raccoglie pietre dalle forme insolite.', 'È affascinato dai suoni e dai ritmi.'],
});
