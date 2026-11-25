import { createClient } from '../../node_modules/@supabase/supabase-js/dist/index.mjs';
import crypto from 'node:crypto';

const API_URL = 'http://127.0.0.1:54421';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const JWT_SECRET = 'super-secret-jwt-token-with-at-least-32-characters-long';

function makeAuthJwt() {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    aud: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
    sub: '00000000-0000-4000-a000-000000000001',
    email: 'staff01@nordikos-synthetic.test',
    role: 'authenticated'
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

const anonClient = createClient(API_URL, ANON_KEY);
const authToken = makeAuthJwt();
const authClient = createClient(API_URL, ANON_KEY, {
  global: { headers: { Authorization: `Bearer ${authToken}` } }
});

const createdIds = {
  clientId: null,
  requestId: null,
  orderIdFromAccept: null,
  orderIdFromPosWithModId: null,
  orderIdFromPosNoModIdKnown: null
};

async function run() {
  const report = {};

  // =========================================================================
  // 1. FLUJO ANÓNIMO VIEJO DE `main` EN `/menu` CONTRA BD LOCAL POST-M4
  // =========================================================================
  const { data: serviceTypes, error: stErr } = await anonClient
    .from('tipos_servicio').select('id, nombre').order('id');
  if (stErr) throw stErr;

  const { data: paymentMethods, error: pmErr } = await anonClient
    .from('metodos_pago').select('id, nombre').order('id');
  if (pmErr) throw pmErr;

  const { data: prods, error: prodErr } = await anonClient
    .from('productos')
    .select('*, producto_variantes(*), producto_fotos(*), producto_modificadores(modificador_id, modificadores(*, modificador_categorias(*)))')
    .eq('visible', true);
  if (prodErr) throw prodErr;

  const synthPhone = '951999' + String(Date.now()).slice(-4);

  // Exacto main:OrdersRequestsApi.findClientByPhone
  const { data: foundBefore, error: findErr1 } = await anonClient
    .from('clientes').select('*').eq('telefono', synthPhone).maybeSingle();
  if (findErr1) throw findErr1;

  // Exacto main:OrdersRequestsApi.createClient
  const { data: newClient, error: createCliErr } = await anonClient
    .from('clientes')
    .insert({ nombre: 'Comensal Legacy Main', telefono: synthPhone, direccion: 'Calle Legacy 10' })
    .select().single();
  if (createCliErr) throw createCliErr;
  createdIds.clientId = newClient.id;

  // Exacto main:OrdersRequestsApi.findClientByPhone + updateClient (segundo pedido del mismo cliente)
  const { data: foundExisting, error: findErr2 } = await anonClient
    .from('clientes').select('*').eq('telefono', synthPhone).maybeSingle();
  if (findErr2 || !foundExisting) throw findErr2 || new Error('findClientByPhone no encontró cliente creado');

  const { data: updatedClient, error: updCliErr } = await anonClient
    .from('clientes')
    .update({ direccion: 'Calle Legacy 20' })
    .eq('id', foundExisting.id)
    .select().single();
  if (updCliErr) throw updCliErr;

  // Exacto main:OrdersRequestsApi.createOrderRequest (dispara trigger generate_request_code() con search_path='')
  const { data: oldReq, error: reqErr } = await anonClient
    .from('order_requests')
    .insert({
      cliente_id: updatedClient.id,
      total: 175,
      nota_general: 'Prueba legacy main',
      tipo_servicio_id: 3,
      numero_mesa: null,
      direccion_entrega: 'Calle Legacy 20',
      referencias: 'Puerta verde',
      metodo_pago_id: 4,
      latitude: 17.0654,
      longitude: -96.7236,
      accuracy: 10,
      estado: 'pending'
    })
    .select().single();
  if (reqErr || !oldReq?.request_code?.startsWith('REQ-')) {
    throw reqErr || new Error('generate_request_code no generó código REQ-');
  }
  createdIds.requestId = oldReq.id;

  // Exacto main:OrdersRequestsApi.insertRequestItems
  const { data: oldReqItems, error: reqItemsErr } = await anonClient
    .from('order_request_items')
    .insert([{
      request_id: oldReq.id,
      producto_id: 102,
      variante_id: null,
      nombre_producto: 'Hamburguesa Vikinga Doble',
      cantidad: 1,
      precio_unitario: 175,
      total: 175,
      nota: null
    }])
    .select();
  if (reqItemsErr) throw reqItemsErr;

  // Exacto main:OrdersRequestsApi.insertRequestItemModifiers
  const modInsertRes = await anonClient
    .from('order_request_item_modificadores')
    .insert([{
      request_item_id: oldReqItems[0].id,
      modificador_id: 3,
      nombre_modificador: 'Carne extra',
      cantidad: 1,
      precio_unitario: 20
    }]);
  if (modInsertRes.error) throw modInsertRes.error;

  report.oldAnonMenuFlow = {
    serviceTypesCount: serviceTypes.length,
    paymentMethodsCount: paymentMethods.length,
    visibleProductsCount: prods.length,
    generatedRequestCode: oldReq.request_code,
    clientFoundAndUpdated: updatedClient.direccion === 'Calle Legacy 20',
    requestItemsInserted: oldReqItems.length
  };

  // =========================================================================
  // 2. FLUJO AUTENTICADO VIEJO DE `main` EN `/orders/requests` Y `/orders/new`
  // =========================================================================
  const { data: acceptData, error: acceptErr } = await authClient.rpc('accept_order_request', {
    p_request_id: oldReq.id,
    p_metodo_pago_id: 4,
    p_turno_id: null
  });
  if (acceptErr || acceptData?.status !== 'success') {
    throw acceptErr || new Error('accept_order_request falló: ' + JSON.stringify(acceptData));
  }
  createdIds.orderIdFromAccept = acceptData.order_id;

  // 2a. orders_create_v1 con payload EXACTO de main (modificadores CON modificador_id + variante + updateOrderNote + insertTicket)
  const clientReq1 = 'MAIN-COMPAT-POS-1-' + Date.now();
  const { data: posRes1, error: posErr1 } = await authClient.rpc('orders_create_v1', {
    p_client_request_id: clientReq1,
    p_cliente_id: null,
    p_items: [
      {
        tempId: 'abc1',
        producto_id: 102,
        nombre_producto: 'Hamburguesa Vikinga Doble',
        cantidad: 1,
        nota: 'Término medio',
        modificadores: [
          { modificador_id: 3, nombre_modificador: 'Carne extra', cantidad: 1, precio_unitario: 20 }
        ]
      },
      {
        tempId: 'abc2',
        variante_id: 204,
        producto_id: 106,
        nombre_producto: 'Papas Gajo Nórdicas - Mediana',
        cantidad: 2,
        modificadores: []
      }
    ],
    p_metodo_pago_id: 4,
    p_propina: 0,
    p_tipo_servicio_id: 1,
    p_turno_id: null
  });
  if (posErr1 || posRes1?.status !== 'success') {
    throw posErr1 || new Error('orders_create_v1 main con mod_id falló: ' + JSON.stringify(posRes1));
  }
  createdIds.orderIdFromPosWithModId = posRes1.order_id;

  // Follow-up exacto de OrdersService.sendToServer / createOrder en main: updateOrderNote + insertTicket
  const noteRes = await authClient.from('orders').update({ nota_general: 'Mesa 4' }).eq('id', posRes1.order_id);
  if (noteRes.error) throw noteRes.error;
  const ticketRes = await authClient.from('tickets').insert({ order_id: posRes1.order_id, tipo: 'ticket_llevar', impreso: false });
  if (ticketRes.error) throw ticketRes.error;

  // 2b. orders_create_v1 con payload SIN modificador_id pero nombre existente en BD
  const clientReq2 = 'MAIN-COMPAT-POS-NOID-' + Date.now();
  const { data: posRes2, error: posErr2 } = await authClient.rpc('orders_create_v1', {
    p_client_request_id: clientReq2,
    p_cliente_id: null,
    p_items: [
      {
        tempId: 'no-id-1',
        producto_id: 102,
        nombre_producto: 'Hamburguesa Vikinga Doble',
        cantidad: 1,
        modificadores: [
          { nombre_modificador: 'Carne extra', cantidad: 1, precio_unitario: 20 }
        ]
      }
    ],
    p_metodo_pago_id: 4,
    p_propina: 0,
    p_tipo_servicio_id: 1,
    p_turno_id: null
  });
  if (posErr2 || posRes2?.status !== 'success') {
    throw posErr2 || new Error('orders_create_v1 sin mod_id conocido falló: ' + JSON.stringify(posRes2));
  }
  createdIds.orderIdFromPosNoModIdKnown = posRes2.order_id;

  // 2c. addItemsToOrder exacto de main (INSERT en order_items + order_item_modificadores SIN modificador_id)
  const { data: extraItem, error: extraItemErr } = await authClient
    .from('order_items')
    .insert({
      order_id: posRes1.order_id,
      producto_id: 102,
      nombre_producto: 'Hamburguesa Vikinga Doble',
      cantidad: 1,
      nota: null,
      precio_unitario: 175,
      total: 175
    })
    .select().single();
  if (extraItemErr) throw extraItemErr;

  const extraModRes = await authClient
    .from('order_item_modificadores')
    .insert([{
      order_item_id: extraItem.id,
      nombre_modificador: 'Carne extra',
      cantidad: 1,
      precio_unitario: 20
    }]);
  if (extraModRes.error) throw extraModRes.error;

  report.oldAuthPosFlow = {
    acceptRequestResult: acceptData,
    posOrderWithModId: posRes1,
    posOrderWithoutModIdKnown: posRes2,
    addItemsToOrderWithoutModIdOk: true
  };

  console.log('MAIN_COMPAT_E2E_REPORT:' + JSON.stringify(report, null, 2));
}

async function cleanup() {
  if (createdIds.orderIdFromPosWithModId) {
    await authClient.from('tickets').delete().eq('order_id', createdIds.orderIdFromPosWithModId);
    await authClient.from('orders').delete().eq('id', createdIds.orderIdFromPosWithModId);
  }
  if (createdIds.orderIdFromPosNoModIdKnown) {
    await authClient.from('orders').delete().eq('id', createdIds.orderIdFromPosNoModIdKnown);
  }
  if (createdIds.orderIdFromAccept) {
    await authClient.from('orders').delete().eq('id', createdIds.orderIdFromAccept);
  }
  if (createdIds.requestId) {
    await authClient.from('order_requests').delete().eq('id', createdIds.requestId);
  }
  if (createdIds.clientId) {
    await authClient.from('clientes').delete().eq('id', createdIds.clientId);
  }
}

run()
  .then(async () => {
    await cleanup();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('MAIN_COMPAT_E2E_ERROR:', err);
    await cleanup();
    process.exit(1);
  });
