export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.1"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      cajas: {
        Row: {
          activo: boolean
          codigo: string
          created_at: string
          id: number
          nombre: string
          sucursal_id: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          codigo: string
          created_at?: string
          id?: never
          nombre: string
          sucursal_id?: number
          updated_at?: string
        }
        Update: {
          activo?: boolean
          codigo?: string
          created_at?: string
          id?: never
          nombre?: string
          sucursal_id?: number
          updated_at?: string
        }
        Relationships: []
      }
      calificaciones_pedido: {
        Row: {
          cliente_id: number
          comentario: string | null
          created_at: string
          id: number
          order_id: number
          puntuacion_comida: number | null
          puntuacion_entrega: number | null
          puntuacion_general: number
          puntuacion_servicio: number | null
          respondido_en: string | null
          respondido_por: string | null
          respuesta_gerencia: string | null
          sucursal_id: number
          updated_at: string
          visible_publico: boolean
        }
        ComputedFields: never
        Insert: {
          cliente_id: number
          comentario?: string | null
          created_at?: string
          id?: number
          order_id: number
          puntuacion_comida?: number | null
          puntuacion_entrega?: number | null
          puntuacion_general: number
          puntuacion_servicio?: number | null
          respondido_en?: string | null
          respondido_por?: string | null
          respuesta_gerencia?: string | null
          sucursal_id?: number
          updated_at?: string
          visible_publico?: boolean
        }
        Update: {
          cliente_id?: number
          comentario?: string | null
          created_at?: string
          id?: number
          order_id?: number
          puntuacion_comida?: number | null
          puntuacion_entrega?: number | null
          puntuacion_general?: number
          puntuacion_servicio?: number | null
          respondido_en?: string | null
          respondido_por?: string | null
          respuesta_gerencia?: string | null
          sucursal_id?: number
          updated_at?: string
          visible_publico?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "calificaciones_pedido_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calificaciones_pedido_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calificaciones_pedido_respondido_por_fkey"
            columns: ["respondido_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
        ]
      }
      canjes_cupon: {
        Row: {
          canjeado_por: string | null
          cliente_id: number | null
          created_at: string
          cupon_id: number
          descuento_pedido_id: number | null
          estado: string
          id: number
          monto_descuento_aplicado: number
          order_id: number | null
          order_request_id: number | null
          sucursal_id: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          canjeado_por?: string | null
          cliente_id?: number | null
          created_at?: string
          cupon_id: number
          descuento_pedido_id?: number | null
          estado?: string
          id?: number
          monto_descuento_aplicado?: number
          order_id?: number | null
          order_request_id?: number | null
          sucursal_id?: number
          updated_at?: string
        }
        Update: {
          canjeado_por?: string | null
          cliente_id?: number | null
          created_at?: string
          cupon_id?: number
          descuento_pedido_id?: number | null
          estado?: string
          id?: number
          monto_descuento_aplicado?: number
          order_id?: number | null
          order_request_id?: number | null
          sucursal_id?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "canjes_cupon_canjeado_por_fkey"
            columns: ["canjeado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "canjes_cupon_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "canjes_cupon_cupon_id_fkey"
            columns: ["cupon_id"]
            isOneToOne: false
            referencedRelation: "cupones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "canjes_cupon_descuento_pedido_id_fkey"
            columns: ["descuento_pedido_id"]
            isOneToOne: false
            referencedRelation: "descuentos_pedido"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "canjes_cupon_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "canjes_cupon_order_request_id_fkey"
            columns: ["order_request_id"]
            isOneToOne: false
            referencedRelation: "order_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      categorias: {
        Row: {
          created_at: string | null
          descripcion: string | null
          estacion_cocina_default_id: number | null
          id: number
          nombre: string
          orden: number | null
          updated_at: string | null
          visible: boolean | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          descripcion?: string | null
          estacion_cocina_default_id?: number | null
          id?: never
          nombre: string
          orden?: number | null
          updated_at?: string | null
          visible?: boolean | null
        }
        Update: {
          created_at?: string | null
          descripcion?: string | null
          estacion_cocina_default_id?: number | null
          id?: never
          nombre?: string
          orden?: number | null
          updated_at?: string | null
          visible?: boolean | null
        }
        Relationships: [
          {
            foreignKeyName: "categorias_estacion_cocina_default_id_fkey"
            columns: ["estacion_cocina_default_id"]
            isOneToOne: false
            referencedRelation: "estaciones_cocina"
            referencedColumns: ["id"]
          },
        ]
      }
      categorias_insumos: {
        Row: {
          created_at: string
          id: number
          nombre: string
          orden: number
          sucursal_id: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          nombre: string
          orden?: number
          sucursal_id?: number
        }
        Update: {
          created_at?: string
          id?: never
          nombre?: string
          orden?: number
          sucursal_id?: number
        }
        Relationships: []
      }
      categorias_movimiento_caja: {
        Row: {
          activo: boolean
          created_at: string
          id: number
          nombre: string
          requiere_autorizacion_gerente: boolean
          sucursal_id: number
          tipo: string
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          created_at?: string
          id?: never
          nombre: string
          requiere_autorizacion_gerente?: boolean
          sucursal_id?: number
          tipo: string
        }
        Update: {
          activo?: boolean
          created_at?: string
          id?: never
          nombre?: string
          requiere_autorizacion_gerente?: boolean
          sucursal_id?: number
          tipo?: string
        }
        Relationships: []
      }
      clientes: {
        Row: {
          created_at: string | null
          direccion: string | null
          email: string | null
          fecha_nacimiento: string | null
          id: number
          nombre: string | null
          puntos_disponibles: number
          referencias_habituales: string | null
          telefono: string | null
          telefono_normalizado: string | null
          updated_at: string
          usuario_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          direccion?: string | null
          email?: string | null
          fecha_nacimiento?: string | null
          id?: never
          nombre?: string | null
          puntos_disponibles?: number
          referencias_habituales?: string | null
          telefono?: string | null
          telefono_normalizado?: never
          updated_at?: string
          usuario_id?: string | null
        }
        Update: {
          created_at?: string | null
          direccion?: string | null
          email?: string | null
          fecha_nacimiento?: string | null
          id?: never
          nombre?: string | null
          puntos_disponibles?: number
          referencias_habituales?: string | null
          telefono?: string | null
          telefono_normalizado?: never
          updated_at?: string
          usuario_id?: string | null
        }
        Relationships: []
      }
      compras_insumos: {
        Row: {
          confirmado_en: string | null
          confirmado_por: string | null
          created_at: string
          estado: string
          fecha_compra: string
          folio_factura: string | null
          id: number
          impuestos: number
          notas: string | null
          proveedor_id: number
          registrado_por: string | null
          subtotal: number
          sucursal_id: number
          total: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          confirmado_en?: string | null
          confirmado_por?: string | null
          created_at?: string
          estado?: string
          fecha_compra?: string
          folio_factura?: string | null
          id?: never
          impuestos?: number
          notas?: string | null
          proveedor_id: number
          registrado_por?: string | null
          subtotal?: number
          sucursal_id?: number
          total?: number
          updated_at?: string
        }
        Update: {
          confirmado_en?: string | null
          confirmado_por?: string | null
          created_at?: string
          estado?: string
          fecha_compra?: string
          folio_factura?: string | null
          id?: never
          impuestos?: number
          notas?: string | null
          proveedor_id?: number
          registrado_por?: string | null
          subtotal?: number
          sucursal_id?: number
          total?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "compras_insumos_confirmado_por_fkey"
            columns: ["confirmado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "compras_insumos_proveedor_id_fkey"
            columns: ["proveedor_id"]
            isOneToOne: false
            referencedRelation: "proveedores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compras_insumos_registrado_por_fkey"
            columns: ["registrado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
        ]
      }
      configuracion_impresion: {
        Row: {
          activo: boolean
          ancho_papel_mm: number
          auto_imprimir: boolean
          copias: number
          created_at: string
          estacion_cocina_id: number | null
          id: number
          nombre_dispositivo: string
          sucursal_id: number
          tipos_ticket: string[]
          transporte: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          ancho_papel_mm?: number
          auto_imprimir?: boolean
          copias?: number
          created_at?: string
          estacion_cocina_id?: number | null
          id?: number
          nombre_dispositivo: string
          sucursal_id?: number
          tipos_ticket?: string[]
          transporte: string
          updated_at?: string
        }
        Update: {
          activo?: boolean
          ancho_papel_mm?: number
          auto_imprimir?: boolean
          copias?: number
          created_at?: string
          estacion_cocina_id?: number | null
          id?: number
          nombre_dispositivo?: string
          sucursal_id?: number
          tipos_ticket?: string[]
          transporte?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "configuracion_impresion_estacion_cocina_id_fkey"
            columns: ["estacion_cocina_id"]
            isOneToOne: false
            referencedRelation: "estaciones_cocina"
            referencedColumns: ["id"]
          },
        ]
      }
      configuracion_operativa: {
        Row: {
          avisar_distancia_mayor_km: number | null
          coordenadas_actualizadas_en: string | null
          direccion_local: string | null
          envio_gratis_desde_fijo: number | null
          horarios_json: Json | null
          latitud_local: number | null
          longitud_local: number | null
          mensaje_cierre_qr: string | null
          modo_cobertura_envio: string
          nota_envio: string | null
          pedido_minimo_envio_fijo: number | null
          pedidos_qr_activos: boolean
          pedidos_web_activos: boolean
          sucursal_id: number
          tarifa_envio_fija: number | null
          telefono: string | null
          tiempo_domicilio_max: number
          tiempo_domicilio_min: number
          tiempo_estimado_llevar_min: number
          updated_at: string
          updated_by: string | null
          whatsapp: string | null
          zona_horaria: string
        }
        ComputedFields: never
        Insert: {
          avisar_distancia_mayor_km?: number | null
          coordenadas_actualizadas_en?: string | null
          direccion_local?: string | null
          envio_gratis_desde_fijo?: number | null
          horarios_json?: Json | null
          latitud_local?: number | null
          longitud_local?: number | null
          mensaje_cierre_qr?: string | null
          modo_cobertura_envio?: string
          nota_envio?: string | null
          pedido_minimo_envio_fijo?: number | null
          pedidos_qr_activos?: boolean
          pedidos_web_activos?: boolean
          sucursal_id?: number
          tarifa_envio_fija?: number | null
          telefono?: string | null
          tiempo_domicilio_max?: number
          tiempo_domicilio_min?: number
          tiempo_estimado_llevar_min?: number
          updated_at?: string
          updated_by?: string | null
          whatsapp?: string | null
          zona_horaria?: string
        }
        Update: {
          avisar_distancia_mayor_km?: number | null
          coordenadas_actualizadas_en?: string | null
          direccion_local?: string | null
          envio_gratis_desde_fijo?: number | null
          horarios_json?: Json | null
          latitud_local?: number | null
          longitud_local?: number | null
          mensaje_cierre_qr?: string | null
          modo_cobertura_envio?: string
          nota_envio?: string | null
          pedido_minimo_envio_fijo?: number | null
          pedidos_qr_activos?: boolean
          pedidos_web_activos?: boolean
          sucursal_id?: number
          tarifa_envio_fija?: number | null
          telefono?: string | null
          tiempo_domicilio_max?: number
          tiempo_domicilio_min?: number
          tiempo_estimado_llevar_min?: number
          updated_at?: string
          updated_by?: string | null
          whatsapp?: string | null
          zona_horaria?: string
        }
        Relationships: [
          {
            foreignKeyName: "configuracion_operativa_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
        ]
      }
      configuracion_pago: {
        Row: {
          sucursal_id: number
          transferencia_activa: boolean
          transferencia_beneficiario: string | null
          transferencia_clabe: string | null
          transferencia_institucion: string | null
          transferencia_instrucciones: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          sucursal_id?: number
          transferencia_activa?: boolean
          transferencia_beneficiario?: string | null
          transferencia_clabe?: string | null
          transferencia_institucion?: string | null
          transferencia_instrucciones?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          sucursal_id?: number
          transferencia_activa?: boolean
          transferencia_beneficiario?: string | null
          transferencia_clabe?: string | null
          transferencia_institucion?: string | null
          transferencia_instrucciones?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      conteos_fisicos: {
        Row: {
          cerrado_en: string | null
          cerrado_por: string | null
          creado_por: string | null
          created_at: string
          estado: string
          fecha_conteo: string
          id: number
          notas: string | null
          sucursal_id: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cerrado_en?: string | null
          cerrado_por?: string | null
          creado_por?: string | null
          created_at?: string
          estado?: string
          fecha_conteo?: string
          id?: never
          notas?: string | null
          sucursal_id?: number
          updated_at?: string
        }
        Update: {
          cerrado_en?: string | null
          cerrado_por?: string | null
          creado_por?: string | null
          created_at?: string
          estado?: string
          fecha_conteo?: string
          id?: never
          notas?: string | null
          sucursal_id?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conteos_fisicos_cerrado_por_fkey"
            columns: ["cerrado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "conteos_fisicos_creado_por_fkey"
            columns: ["creado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
        ]
      }
      cuentas_financieras: {
        Row: {
          activo: boolean
          created_at: string
          id: number
          moneda: string
          nombre: string
          sucursal_id: number
          tipo_cuenta: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          created_at?: string
          id?: never
          moneda?: string
          nombre: string
          sucursal_id?: number
          tipo_cuenta: string
          updated_at?: string
        }
        Update: {
          activo?: boolean
          created_at?: string
          id?: never
          moneda?: string
          nombre?: string
          sucursal_id?: number
          tipo_cuenta?: string
          updated_at?: string
        }
        Relationships: []
      }
      cupones: {
        Row: {
          activo: boolean
          codigo: string
          creado_por: string | null
          created_at: string
          descripcion: string | null
          descuento_maximo: number | null
          id: number
          monto_minimo_compra: number
          nombre: string
          solo_primera_compra: boolean
          sucursal_id: number
          tipo_descuento: string
          tipo_servicio_id: number | null
          updated_at: string
          usos_actuales: number
          usos_maximos_globales: number | null
          usos_maximos_por_cliente: number
          valido_desde: string
          valido_hasta: string | null
          valor: number
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          codigo: string
          creado_por?: string | null
          created_at?: string
          descripcion?: string | null
          descuento_maximo?: number | null
          id?: number
          monto_minimo_compra?: number
          nombre: string
          solo_primera_compra?: boolean
          sucursal_id?: number
          tipo_descuento: string
          tipo_servicio_id?: number | null
          updated_at?: string
          usos_actuales?: number
          usos_maximos_globales?: number | null
          usos_maximos_por_cliente?: number
          valido_desde?: string
          valido_hasta?: string | null
          valor: number
        }
        Update: {
          activo?: boolean
          codigo?: string
          creado_por?: string | null
          created_at?: string
          descripcion?: string | null
          descuento_maximo?: number | null
          id?: number
          monto_minimo_compra?: number
          nombre?: string
          solo_primera_compra?: boolean
          sucursal_id?: number
          tipo_descuento?: string
          tipo_servicio_id?: number | null
          updated_at?: string
          usos_actuales?: number
          usos_maximos_globales?: number | null
          usos_maximos_por_cliente?: number
          valido_desde?: string
          valido_hasta?: string | null
          valor?: number
        }
        Relationships: [
          {
            foreignKeyName: "cupones_creado_por_fkey"
            columns: ["creado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "cupones_tipo_servicio_id_fkey"
            columns: ["tipo_servicio_id"]
            isOneToOne: false
            referencedRelation: "tipos_servicio"
            referencedColumns: ["id"]
          },
        ]
      }
      descuentos_pedido: {
        Row: {
          anulado_en: string | null
          anulado_por: string | null
          aplicado_por: string
          autorizado_por: string | null
          created_at: string
          cupon_id: number | null
          estado: string
          etiqueta: string
          id: number
          monto: number
          motivo: string
          order_id: number
          porcentaje: number | null
          sucursal_id: number
          tipo: string
        }
        ComputedFields: never
        Insert: {
          anulado_en?: string | null
          anulado_por?: string | null
          aplicado_por: string
          autorizado_por?: string | null
          created_at?: string
          cupon_id?: number | null
          estado?: string
          etiqueta: string
          id?: never
          monto: number
          motivo: string
          order_id: number
          porcentaje?: number | null
          sucursal_id?: number
          tipo: string
        }
        Update: {
          anulado_en?: string | null
          anulado_por?: string | null
          aplicado_por?: string
          autorizado_por?: string | null
          created_at?: string
          cupon_id?: number | null
          estado?: string
          etiqueta?: string
          id?: never
          monto?: number
          motivo?: string
          order_id?: number
          porcentaje?: number | null
          sucursal_id?: number
          tipo?: string
        }
        Relationships: [
          {
            foreignKeyName: "descuentos_pedido_anulado_por_fkey"
            columns: ["anulado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "descuentos_pedido_aplicado_por_fkey"
            columns: ["aplicado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "descuentos_pedido_autorizado_por_fkey"
            columns: ["autorizado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "descuentos_pedido_cupon_id_fkey"
            columns: ["cupon_id"]
            isOneToOne: false
            referencedRelation: "cupones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "descuentos_pedido_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      direcciones_cliente: {
        Row: {
          cliente_id: number
          created_at: string
          direccion_texto: string
          es_principal: boolean
          etiqueta: string
          id: number
          latitud: number | null
          longitud: number | null
          referencias: string | null
          updated_at: string
          zona_entrega_id: number | null
        }
        ComputedFields: never
        Insert: {
          cliente_id: number
          created_at?: string
          direccion_texto: string
          es_principal?: boolean
          etiqueta: string
          id?: number
          latitud?: number | null
          longitud?: number | null
          referencias?: string | null
          updated_at?: string
          zona_entrega_id?: number | null
        }
        Update: {
          cliente_id?: number
          created_at?: string
          direccion_texto?: string
          es_principal?: boolean
          etiqueta?: string
          id?: number
          latitud?: number | null
          longitud?: number | null
          referencias?: string | null
          updated_at?: string
          zona_entrega_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "direcciones_cliente_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "direcciones_cliente_zona_entrega_id_fkey"
            columns: ["zona_entrega_id"]
            isOneToOne: false
            referencedRelation: "zonas_entrega"
            referencedColumns: ["id"]
          },
        ]
      }
      estaciones_cocina: {
        Row: {
          activa: boolean
          codigo: string
          color_hex: string
          created_at: string
          id: number
          imprime_comanda: boolean
          nombre: string
          orden_visual: number
          sucursal_id: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activa?: boolean
          codigo: string
          color_hex?: string
          created_at?: string
          id?: number
          imprime_comanda?: boolean
          nombre: string
          orden_visual?: number
          sucursal_id?: number
          updated_at?: string
        }
        Update: {
          activa?: boolean
          codigo?: string
          color_hex?: string
          created_at?: string
          id?: number
          imprime_comanda?: boolean
          nombre?: string
          orden_visual?: number
          sucursal_id?: number
          updated_at?: string
        }
        Relationships: []
      }
      eventos_pedido: {
        Row: {
          actor_usuario_id: string | null
          created_at: string
          detalles: NonNullable<Json>
          estado_anterior: string | null
          estado_nuevo: string | null
          id: number
          order_id: number
          tipo_evento: string
        }
        ComputedFields: never
        Insert: {
          actor_usuario_id?: string | null
          created_at?: string
          detalles?: NonNullable<Json>
          estado_anterior?: string | null
          estado_nuevo?: string | null
          id?: number
          order_id: number
          tipo_evento: string
        }
        Update: {
          actor_usuario_id?: string | null
          created_at?: string
          detalles?: NonNullable<Json>
          estado_anterior?: string | null
          estado_nuevo?: string | null
          id?: number
          order_id?: number
          tipo_evento?: string
        }
        Relationships: [
          {
            foreignKeyName: "eventos_pedido_actor_usuario_id_fkey"
            columns: ["actor_usuario_id"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "eventos_pedido_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      insumos: {
        Row: {
          activo: boolean
          categoria_id: number | null
          costo_promedio_ponderado: number
          created_at: string
          estado_stock: string
          id: number
          merma_estandar_pct: number
          nombre: string
          proveedor_preferido_id: number | null
          sku: string | null
          stock_actual: number
          stock_minimo: number
          stock_optimo: number | null
          sucursal_id: number
          ultimo_costo_compra: number
          unidad_medida: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          categoria_id?: number | null
          costo_promedio_ponderado?: number
          created_at?: string
          estado_stock?: string
          id?: never
          merma_estandar_pct?: number
          nombre: string
          proveedor_preferido_id?: number | null
          sku?: string | null
          stock_actual?: number
          stock_minimo?: number
          stock_optimo?: number | null
          sucursal_id?: number
          ultimo_costo_compra?: number
          unidad_medida: string
          updated_at?: string
        }
        Update: {
          activo?: boolean
          categoria_id?: number | null
          costo_promedio_ponderado?: number
          created_at?: string
          estado_stock?: string
          id?: never
          merma_estandar_pct?: number
          nombre?: string
          proveedor_preferido_id?: number | null
          sku?: string | null
          stock_actual?: number
          stock_minimo?: number
          stock_optimo?: number | null
          sucursal_id?: number
          ultimo_costo_compra?: number
          unidad_medida?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "insumos_categoria_id_fkey"
            columns: ["categoria_id"]
            isOneToOne: false
            referencedRelation: "categorias_insumos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "insumos_proveedor_preferido_id_fkey"
            columns: ["proveedor_preferido_id"]
            isOneToOne: false
            referencedRelation: "proveedores"
            referencedColumns: ["id"]
          },
        ]
      }
      items_compra_insumo: {
        Row: {
          cantidad: number
          compra_id: number
          costo_unitario: number
          created_at: string
          id: number
          insumo_id: number
          total_linea: number | null
        }
        ComputedFields: never
        Insert: {
          cantidad: number
          compra_id: number
          costo_unitario: number
          created_at?: string
          id?: never
          insumo_id: number
          total_linea?: never
        }
        Update: {
          cantidad?: number
          compra_id?: number
          costo_unitario?: number
          created_at?: string
          id?: never
          insumo_id?: number
          total_linea?: never
        }
        Relationships: [
          {
            foreignKeyName: "items_compra_insumo_compra_id_fkey"
            columns: ["compra_id"]
            isOneToOne: false
            referencedRelation: "compras_insumos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_compra_insumo_insumo_id_fkey"
            columns: ["insumo_id"]
            isOneToOne: false
            referencedRelation: "insumos"
            referencedColumns: ["id"]
          },
        ]
      }
      items_conteo_fisico: {
        Row: {
          cantidad_contada: number
          cantidad_sistema: number
          conteo_id: number
          costo_unitario: number
          created_at: string
          diferencia: number | null
          id: number
          impacto_monetario: number | null
          insumo_id: number
        }
        ComputedFields: never
        Insert: {
          cantidad_contada: number
          cantidad_sistema?: number
          conteo_id: number
          costo_unitario?: number
          created_at?: string
          diferencia?: never
          id?: never
          impacto_monetario?: never
          insumo_id: number
        }
        Update: {
          cantidad_contada?: number
          cantidad_sistema?: number
          conteo_id?: number
          costo_unitario?: number
          created_at?: string
          diferencia?: never
          id?: never
          impacto_monetario?: never
          insumo_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "items_conteo_fisico_conteo_id_fkey"
            columns: ["conteo_id"]
            isOneToOne: false
            referencedRelation: "conteos_fisicos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_conteo_fisico_insumo_id_fkey"
            columns: ["insumo_id"]
            isOneToOne: false
            referencedRelation: "insumos"
            referencedColumns: ["id"]
          },
        ]
      }
      items_receta: {
        Row: {
          cantidad_neta: number
          created_at: string
          id: number
          insumo_id: number | null
          merma_aplicada_pct: number | null
          receta_id: number
          subproducto_componente_id: number | null
        }
        ComputedFields: never
        Insert: {
          cantidad_neta: number
          created_at?: string
          id?: never
          insumo_id?: number | null
          merma_aplicada_pct?: number | null
          receta_id: number
          subproducto_componente_id?: number | null
        }
        Update: {
          cantidad_neta?: number
          created_at?: string
          id?: never
          insumo_id?: number | null
          merma_aplicada_pct?: number | null
          receta_id?: number
          subproducto_componente_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "items_receta_insumo_id_fkey"
            columns: ["insumo_id"]
            isOneToOne: false
            referencedRelation: "insumos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_receta_receta_id_fkey"
            columns: ["receta_id"]
            isOneToOne: false
            referencedRelation: "recetas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_receta_subproducto_componente_id_fkey"
            columns: ["subproducto_componente_id"]
            isOneToOne: false
            referencedRelation: "subproductos"
            referencedColumns: ["id"]
          },
        ]
      }
      kds_senales: {
        Row: {
          actualizado_en: string
          estacion_cocina_id: number | null
          order_id: number
          ronda: number
          tipo_evento: string
        }
        ComputedFields: never
        Insert: {
          actualizado_en?: string
          estacion_cocina_id?: number | null
          order_id: number
          ronda?: number
          tipo_evento: string
        }
        Update: {
          actualizado_en?: string
          estacion_cocina_id?: number | null
          order_id?: number
          ronda?: number
          tipo_evento?: string
        }
        Relationships: [
          {
            foreignKeyName: "kds_senales_estacion_cocina_id_fkey"
            columns: ["estacion_cocina_id"]
            isOneToOne: false
            referencedRelation: "estaciones_cocina"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kds_senales_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      mesas: {
        Row: {
          activa: boolean
          capacidad: number
          created_at: string
          estado: string
          id: number
          nombre: string | null
          numero: string
          orden_actual_id: number | null
          qr_generado_en: string
          sucursal_id: number
          token_qr: string
          unida_a_mesa_id: number | null
          updated_at: string
          zona_id: number
        }
        ComputedFields: never
        Insert: {
          activa?: boolean
          capacidad?: number
          created_at?: string
          estado?: string
          id?: number
          nombre?: string | null
          numero: string
          orden_actual_id?: number | null
          qr_generado_en?: string
          sucursal_id?: number
          token_qr?: string
          unida_a_mesa_id?: number | null
          updated_at?: string
          zona_id: number
        }
        Update: {
          activa?: boolean
          capacidad?: number
          created_at?: string
          estado?: string
          id?: number
          nombre?: string | null
          numero?: string
          orden_actual_id?: number | null
          qr_generado_en?: string
          sucursal_id?: number
          token_qr?: string
          unida_a_mesa_id?: number | null
          updated_at?: string
          zona_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "mesas_orden_actual_id_fkey"
            columns: ["orden_actual_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mesas_unida_a_mesa_id_fkey"
            columns: ["unida_a_mesa_id"]
            isOneToOne: false
            referencedRelation: "mesas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mesas_zona_id_fkey"
            columns: ["zona_id"]
            isOneToOne: false
            referencedRelation: "zonas"
            referencedColumns: ["id"]
          },
        ]
      }
      metodos_pago: {
        Row: {
          activo: boolean
          created_at: string | null
          cuenta_financiera_id: number | null
          disponible_menu_web: boolean
          disponible_pos: boolean
          id: number
          nombre: string
          sucursal_id: number
          tipo: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          created_at?: string | null
          cuenta_financiera_id?: number | null
          disponible_menu_web?: boolean
          disponible_pos?: boolean
          id?: never
          nombre: string
          sucursal_id?: number
          tipo: string
          updated_at?: string | null
        }
        Update: {
          activo?: boolean
          created_at?: string | null
          cuenta_financiera_id?: number | null
          disponible_menu_web?: boolean
          disponible_pos?: boolean
          id?: never
          nombre?: string
          sucursal_id?: number
          tipo?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "metodos_pago_cuenta_financiera_id_fkey"
            columns: ["cuenta_financiera_id"]
            isOneToOne: false
            referencedRelation: "cuentas_financieras"
            referencedColumns: ["id"]
          },
        ]
      }
      modificador_categorias: {
        Row: {
          created_at: string | null
          descripcion: string | null
          id: number
          max_selections: number
          min_selections: number
          nombre: string
          obligatorio: boolean
          orden_visual: number
          tipo_seleccion: string
          updated_at: string | null
          visible: boolean | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          descripcion?: string | null
          id?: never
          max_selections?: number
          min_selections?: number
          nombre: string
          obligatorio?: boolean
          orden_visual?: number
          tipo_seleccion?: string
          updated_at?: string | null
          visible?: boolean | null
        }
        Update: {
          created_at?: string | null
          descripcion?: string | null
          id?: never
          max_selections?: number
          min_selections?: number
          nombre?: string
          obligatorio?: boolean
          orden_visual?: number
          tipo_seleccion?: string
          updated_at?: string | null
          visible?: boolean | null
        }
        Relationships: []
      }
      modificadores: {
        Row: {
          cantidad_maxima: number | null
          categoria_id: number | null
          costo: number | null
          created_at: string | null
          descuento: number | null
          disponible: boolean
          id: number
          nombre: string
          precio: number
          sku: string | null
          updated_at: string | null
          visible: boolean | null
        }
        ComputedFields: never
        Insert: {
          cantidad_maxima?: number | null
          categoria_id?: number | null
          costo?: number | null
          created_at?: string | null
          descuento?: number | null
          disponible?: boolean
          id?: never
          nombre: string
          precio: number
          sku?: string | null
          updated_at?: string | null
          visible?: boolean | null
        }
        Update: {
          cantidad_maxima?: number | null
          categoria_id?: number | null
          costo?: number | null
          created_at?: string | null
          descuento?: number | null
          disponible?: boolean
          id?: never
          nombre?: string
          precio?: number
          sku?: string | null
          updated_at?: string | null
          visible?: boolean | null
        }
        Relationships: [
          {
            foreignKeyName: "modificadores_categoria_id_fkey"
            columns: ["categoria_id"]
            isOneToOne: false
            referencedRelation: "modificador_categorias"
            referencedColumns: ["id"]
          },
        ]
      }
      movimientos_caja: {
        Row: {
          autorizado_por: string | null
          categoria_id: number
          created_at: string
          descripcion: string
          estado: string
          id: number
          monto: number
          registrado_por: string
          sucursal_id: number
          tipo: string
          turno_caja_id: number
        }
        ComputedFields: never
        Insert: {
          autorizado_por?: string | null
          categoria_id: number
          created_at?: string
          descripcion: string
          estado?: string
          id?: never
          monto: number
          registrado_por: string
          sucursal_id?: number
          tipo: string
          turno_caja_id: number
        }
        Update: {
          autorizado_por?: string | null
          categoria_id?: number
          created_at?: string
          descripcion?: string
          estado?: string
          id?: never
          monto?: number
          registrado_por?: string
          sucursal_id?: number
          tipo?: string
          turno_caja_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "movimientos_caja_autorizado_por_fkey"
            columns: ["autorizado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "movimientos_caja_categoria_id_fkey"
            columns: ["categoria_id"]
            isOneToOne: false
            referencedRelation: "categorias_movimiento_caja"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimientos_caja_registrado_por_fkey"
            columns: ["registrado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "movimientos_caja_turno_caja_id_fkey"
            columns: ["turno_caja_id"]
            isOneToOne: false
            referencedRelation: "turnos_caja"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimientos_caja_turno_caja_id_fkey"
            columns: ["turno_caja_id"]
            isOneToOne: false
            referencedRelation: "v_mi_turno_caja_actual"
            referencedColumns: ["id"]
          },
        ]
      }
      movimientos_inventario: {
        Row: {
          actor_usuario_id: string | null
          cantidad: number
          costo_unitario: number
          created_at: string
          id: number
          idempotency_key: string | null
          insumo_id: number | null
          motivo: string | null
          referencia_id: number | null
          referencia_tabla: string | null
          stock_anterior: number
          stock_posterior: number
          subproducto_id: number | null
          sucursal_id: number
          tipo_movimiento: string
        }
        ComputedFields: never
        Insert: {
          actor_usuario_id?: string | null
          cantidad: number
          costo_unitario?: number
          created_at?: string
          id?: never
          idempotency_key?: string | null
          insumo_id?: number | null
          motivo?: string | null
          referencia_id?: number | null
          referencia_tabla?: string | null
          stock_anterior: number
          stock_posterior: number
          subproducto_id?: number | null
          sucursal_id?: number
          tipo_movimiento: string
        }
        Update: {
          actor_usuario_id?: string | null
          cantidad?: number
          costo_unitario?: number
          created_at?: string
          id?: never
          idempotency_key?: string | null
          insumo_id?: number | null
          motivo?: string | null
          referencia_id?: number | null
          referencia_tabla?: string | null
          stock_anterior?: number
          stock_posterior?: number
          subproducto_id?: number | null
          sucursal_id?: number
          tipo_movimiento?: string
        }
        Relationships: [
          {
            foreignKeyName: "movimientos_inventario_actor_usuario_id_fkey"
            columns: ["actor_usuario_id"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "movimientos_inventario_insumo_id_fkey"
            columns: ["insumo_id"]
            isOneToOne: false
            referencedRelation: "insumos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimientos_inventario_subproducto_id_fkey"
            columns: ["subproducto_id"]
            isOneToOne: false
            referencedRelation: "subproductos"
            referencedColumns: ["id"]
          },
        ]
      }
      movimientos_puntos_lealtad: {
        Row: {
          cliente_id: number
          created_at: string
          descripcion: string
          id: number
          order_id: number | null
          puntos: number
          recompensa_id: number | null
          registrado_por: string | null
          saldo_resultante: number
          sucursal_id: number
          tipo: string
        }
        ComputedFields: never
        Insert: {
          cliente_id: number
          created_at?: string
          descripcion: string
          id?: number
          order_id?: number | null
          puntos: number
          recompensa_id?: number | null
          registrado_por?: string | null
          saldo_resultante: number
          sucursal_id?: number
          tipo: string
        }
        Update: {
          cliente_id?: number
          created_at?: string
          descripcion?: string
          id?: number
          order_id?: number | null
          puntos?: number
          recompensa_id?: number | null
          registrado_por?: string | null
          saldo_resultante?: number
          sucursal_id?: number
          tipo?: string
        }
        Relationships: [
          {
            foreignKeyName: "movimientos_puntos_lealtad_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimientos_puntos_lealtad_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimientos_puntos_lealtad_recompensa_id_fkey"
            columns: ["recompensa_id"]
            isOneToOne: false
            referencedRelation: "recompensas_lealtad"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "movimientos_puntos_lealtad_registrado_por_fkey"
            columns: ["registrado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
        ]
      }
      order_daily_counter: {
        Row: {
          fecha: string
          last_value: number
        }
        ComputedFields: never
        Insert: {
          fecha: string
          last_value: number
        }
        Update: {
          fecha?: string
          last_value?: number
        }
        Relationships: []
      }
      order_item_modificadores: {
        Row: {
          cantidad: number
          costo_unitario: number
          id: number
          modificador_id: number | null
          nombre_modificador: string
          order_item_id: number | null
          precio_unitario: number
        }
        ComputedFields: never
        Insert: {
          cantidad: number
          costo_unitario?: number
          id?: never
          modificador_id?: number | null
          nombre_modificador: string
          order_item_id?: number | null
          precio_unitario: number
        }
        Update: {
          cantidad?: number
          costo_unitario?: number
          id?: never
          modificador_id?: number | null
          nombre_modificador?: string
          order_item_id?: number | null
          precio_unitario?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_item_modificadores_modificador_id_fkey"
            columns: ["modificador_id"]
            isOneToOne: false
            referencedRelation: "modificadores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_item_modificadores_order_item_id_fkey"
            columns: ["order_item_id"]
            isOneToOne: false
            referencedRelation: "order_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_item_modificadores_order_item_id_fkey"
            columns: ["order_item_id"]
            isOneToOne: false
            referencedRelation: "v_cola_kds"
            referencedColumns: ["item_id"]
          },
        ]
      }
      order_items: {
        Row: {
          batch_request_id: string | null
          cancelado_en: string | null
          cancelado_por: string | null
          cantidad: number
          costo_unitario: number
          estacion_cocina_id: number | null
          estado: string | null
          estado_cocina: string
          id: number
          iniciado_en: string | null
          listo_en: string | null
          motivo_cancelacion: string | null
          nombre_producto: string
          nota: string | null
          order_id: number | null
          precio_unitario: number
          producto_id: number | null
          ronda: number
          servido_en: string | null
          total: number
          variante_id: number | null
        }
        ComputedFields: never
        Insert: {
          batch_request_id?: string | null
          cancelado_en?: string | null
          cancelado_por?: string | null
          cantidad: number
          costo_unitario?: number
          estacion_cocina_id?: number | null
          estado?: string | null
          estado_cocina?: string
          id?: never
          iniciado_en?: string | null
          listo_en?: string | null
          motivo_cancelacion?: string | null
          nombre_producto: string
          nota?: string | null
          order_id?: number | null
          precio_unitario: number
          producto_id?: number | null
          ronda?: number
          servido_en?: string | null
          total: number
          variante_id?: number | null
        }
        Update: {
          batch_request_id?: string | null
          cancelado_en?: string | null
          cancelado_por?: string | null
          cantidad?: number
          costo_unitario?: number
          estacion_cocina_id?: number | null
          estado?: string | null
          estado_cocina?: string
          id?: never
          iniciado_en?: string | null
          listo_en?: string | null
          motivo_cancelacion?: string | null
          nombre_producto?: string
          nota?: string | null
          order_id?: number | null
          precio_unitario?: number
          producto_id?: number | null
          ronda?: number
          servido_en?: string | null
          total?: number
          variante_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "order_items_cancelado_por_fkey"
            columns: ["cancelado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "order_items_estacion_cocina_id_fkey"
            columns: ["estacion_cocina_id"]
            isOneToOne: false
            referencedRelation: "estaciones_cocina"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_producto_id_fkey"
            columns: ["producto_id"]
            isOneToOne: false
            referencedRelation: "productos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_variante_id_fkey"
            columns: ["variante_id"]
            isOneToOne: false
            referencedRelation: "producto_variantes"
            referencedColumns: ["id"]
          },
        ]
      }
      order_request_item_modificadores: {
        Row: {
          cantidad: number
          id: number
          modificador_id: number | null
          nombre_modificador: string
          precio_unitario: number
          request_item_id: number | null
        }
        ComputedFields: never
        Insert: {
          cantidad: number
          id?: never
          modificador_id?: number | null
          nombre_modificador: string
          precio_unitario?: number
          request_item_id?: number | null
        }
        Update: {
          cantidad?: number
          id?: never
          modificador_id?: number | null
          nombre_modificador?: string
          precio_unitario?: number
          request_item_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "order_request_item_modificadores_modificador_id_fkey"
            columns: ["modificador_id"]
            isOneToOne: false
            referencedRelation: "modificadores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_request_item_modificadores_request_item_id_fkey"
            columns: ["request_item_id"]
            isOneToOne: false
            referencedRelation: "order_request_items"
            referencedColumns: ["id"]
          },
        ]
      }
      order_request_items: {
        Row: {
          cantidad: number
          id: number
          nombre_producto: string
          nota: string | null
          precio_unitario: number
          producto_id: number | null
          request_id: number | null
          total: number
          variante_id: number | null
        }
        ComputedFields: never
        Insert: {
          cantidad: number
          id?: never
          nombre_producto: string
          nota?: string | null
          precio_unitario: number
          producto_id?: number | null
          request_id?: number | null
          total: number
          variante_id?: number | null
        }
        Update: {
          cantidad?: number
          id?: never
          nombre_producto?: string
          nota?: string | null
          precio_unitario?: number
          producto_id?: number | null
          request_id?: number | null
          total?: number
          variante_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "order_request_items_producto_id_fkey"
            columns: ["producto_id"]
            isOneToOne: false
            referencedRelation: "productos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_request_items_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "order_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_request_items_variante_id_fkey"
            columns: ["variante_id"]
            isOneToOne: false
            referencedRelation: "producto_variantes"
            referencedColumns: ["id"]
          },
        ]
      }
      order_requests: {
        Row: {
          accepted_at: string | null
          accuracy: number | null
          cliente_id: number | null
          codigo_cupon: string | null
          costo_envio: number | null
          created_at: string | null
          cupon_id: number | null
          descuento_estimado: number
          direccion_entrega: string | null
          distancia_km: number | null
          estado: string
          expira_en: string
          id: number
          idempotency_key: string | null
          latitude: number | null
          longitude: number | null
          mesa_id: number | null
          metodo_pago_id: number | null
          motivo_rechazo: string | null
          nota_general: string | null
          numero_mesa: string | null
          origen_qr: boolean
          pago_estado: string
          referencias: string | null
          request_code: string | null
          requiere_confirmacion_envio: boolean
          revisado_en: string | null
          revisado_por: string | null
          tipo_servicio_id: number | null
          total: number
          zona_entrega_id: number | null
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          accuracy?: number | null
          cliente_id?: number | null
          codigo_cupon?: string | null
          costo_envio?: number | null
          created_at?: string | null
          cupon_id?: number | null
          descuento_estimado?: number
          direccion_entrega?: string | null
          distancia_km?: number | null
          estado?: string
          expira_en?: string
          id?: never
          idempotency_key?: string | null
          latitude?: number | null
          longitude?: number | null
          mesa_id?: number | null
          metodo_pago_id?: number | null
          motivo_rechazo?: string | null
          nota_general?: string | null
          numero_mesa?: string | null
          origen_qr?: boolean
          pago_estado?: string
          referencias?: string | null
          request_code?: string | null
          requiere_confirmacion_envio?: boolean
          revisado_en?: string | null
          revisado_por?: string | null
          tipo_servicio_id?: number | null
          total: number
          zona_entrega_id?: number | null
        }
        Update: {
          accepted_at?: string | null
          accuracy?: number | null
          cliente_id?: number | null
          codigo_cupon?: string | null
          costo_envio?: number | null
          created_at?: string | null
          cupon_id?: number | null
          descuento_estimado?: number
          direccion_entrega?: string | null
          distancia_km?: number | null
          estado?: string
          expira_en?: string
          id?: never
          idempotency_key?: string | null
          latitude?: number | null
          longitude?: number | null
          mesa_id?: number | null
          metodo_pago_id?: number | null
          motivo_rechazo?: string | null
          nota_general?: string | null
          numero_mesa?: string | null
          origen_qr?: boolean
          pago_estado?: string
          referencias?: string | null
          request_code?: string | null
          requiere_confirmacion_envio?: boolean
          revisado_en?: string | null
          revisado_por?: string | null
          tipo_servicio_id?: number | null
          total?: number
          zona_entrega_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "order_requests_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_requests_cupon_id_fkey"
            columns: ["cupon_id"]
            isOneToOne: false
            referencedRelation: "cupones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_requests_mesa_id_fkey"
            columns: ["mesa_id"]
            isOneToOne: false
            referencedRelation: "mesas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_requests_metodo_pago_id_fkey"
            columns: ["metodo_pago_id"]
            isOneToOne: false
            referencedRelation: "metodos_pago"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_requests_revisado_por_fkey"
            columns: ["revisado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "order_requests_tipo_servicio_id_fkey"
            columns: ["tipo_servicio_id"]
            isOneToOne: false
            referencedRelation: "tipos_servicio"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_requests_zona_entrega_id_fkey"
            columns: ["zona_entrega_id"]
            isOneToOne: false
            referencedRelation: "zonas_entrega"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          accuracy: number | null
          aprobado_cancelacion_por: string | null
          cancelado_en: string | null
          cancelado_por: string | null
          cargo_servicio: number
          client_request_id: string | null
          cliente_id: number | null
          costo_envio: number
          creado_por: string | null
          direccion_entrega: string | null
          estado_entrega: string
          estado_pago: string
          estado_pedido: string
          fecha_cierre: string | null
          fecha_creacion: string | null
          fecha_operativa: string | null
          hora_asignacion_reparto: string | null
          hora_entrega_real: string | null
          hora_salida_reparto: string | null
          id: number
          instrucciones_entrega: string | null
          latitude: number | null
          longitude: number | null
          mesa_id: number | null
          metodo_pago_id: number | null
          motivo_cancelacion: string | null
          motivo_fallo_entrega: string | null
          nota_general: string | null
          numero_comensales: number | null
          numero_mesa: string | null
          numero_orden: number | null
          propina: number | null
          referencias: string | null
          repartidor_id: string | null
          ronda_actual: number
          subtotal: number
          sucursal_id: number
          tipo_servicio_id: number | null
          total: number
          total_descuentos: number
          total_impuestos: number
          total_pagado: number
          turno_caja_id: number | null
          turno_id: number | null
          zona_entrega_id: number | null
        }
        ComputedFields: never
        Insert: {
          accuracy?: number | null
          aprobado_cancelacion_por?: string | null
          cancelado_en?: string | null
          cancelado_por?: string | null
          cargo_servicio?: number
          client_request_id?: string | null
          cliente_id?: number | null
          costo_envio?: number
          creado_por?: string | null
          direccion_entrega?: string | null
          estado_entrega?: string
          estado_pago?: string
          estado_pedido?: string
          fecha_cierre?: string | null
          fecha_creacion?: string | null
          fecha_operativa?: never
          hora_asignacion_reparto?: string | null
          hora_entrega_real?: string | null
          hora_salida_reparto?: string | null
          id?: never
          instrucciones_entrega?: string | null
          latitude?: number | null
          longitude?: number | null
          mesa_id?: number | null
          metodo_pago_id?: number | null
          motivo_cancelacion?: string | null
          motivo_fallo_entrega?: string | null
          nota_general?: string | null
          numero_comensales?: number | null
          numero_mesa?: string | null
          numero_orden?: number | null
          propina?: number | null
          referencias?: string | null
          repartidor_id?: string | null
          ronda_actual?: number
          subtotal?: number
          sucursal_id?: number
          tipo_servicio_id?: number | null
          total: number
          total_descuentos?: number
          total_impuestos?: number
          total_pagado?: number
          turno_caja_id?: number | null
          turno_id?: number | null
          zona_entrega_id?: number | null
        }
        Update: {
          accuracy?: number | null
          aprobado_cancelacion_por?: string | null
          cancelado_en?: string | null
          cancelado_por?: string | null
          cargo_servicio?: number
          client_request_id?: string | null
          cliente_id?: number | null
          costo_envio?: number
          creado_por?: string | null
          direccion_entrega?: string | null
          estado_entrega?: string
          estado_pago?: string
          estado_pedido?: string
          fecha_cierre?: string | null
          fecha_creacion?: string | null
          fecha_operativa?: never
          hora_asignacion_reparto?: string | null
          hora_entrega_real?: string | null
          hora_salida_reparto?: string | null
          id?: never
          instrucciones_entrega?: string | null
          latitude?: number | null
          longitude?: number | null
          mesa_id?: number | null
          metodo_pago_id?: number | null
          motivo_cancelacion?: string | null
          motivo_fallo_entrega?: string | null
          nota_general?: string | null
          numero_comensales?: number | null
          numero_mesa?: string | null
          numero_orden?: number | null
          propina?: number | null
          referencias?: string | null
          repartidor_id?: string | null
          ronda_actual?: number
          subtotal?: number
          sucursal_id?: number
          tipo_servicio_id?: number | null
          total?: number
          total_descuentos?: number
          total_impuestos?: number
          total_pagado?: number
          turno_caja_id?: number | null
          turno_id?: number | null
          zona_entrega_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_aprobado_cancelacion_por_fkey"
            columns: ["aprobado_cancelacion_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "orders_cancelado_por_fkey"
            columns: ["cancelado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "orders_cliente_id_fkey"
            columns: ["cliente_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_creado_por_fkey"
            columns: ["creado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "orders_mesa_id_fkey"
            columns: ["mesa_id"]
            isOneToOne: false
            referencedRelation: "mesas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_metodo_pago_id_fkey"
            columns: ["metodo_pago_id"]
            isOneToOne: false
            referencedRelation: "metodos_pago"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_repartidor_id_fkey"
            columns: ["repartidor_id"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "orders_tipo_servicio_id_fkey"
            columns: ["tipo_servicio_id"]
            isOneToOne: false
            referencedRelation: "tipos_servicio"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_turno_caja_id_fkey"
            columns: ["turno_caja_id"]
            isOneToOne: false
            referencedRelation: "turnos_caja"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_turno_caja_id_fkey"
            columns: ["turno_caja_id"]
            isOneToOne: false
            referencedRelation: "v_mi_turno_caja_actual"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_turno_id_fkey"
            columns: ["turno_id"]
            isOneToOne: false
            referencedRelation: "turnos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_zona_entrega_id_fkey"
            columns: ["zona_entrega_id"]
            isOneToOne: false
            referencedRelation: "zonas_entrega"
            referencedColumns: ["id"]
          },
        ]
      }
      pagos_pedido: {
        Row: {
          anulado_en: string | null
          anulado_por: string | null
          cambio_entregado: number
          created_at: string
          estado: string
          id: number
          metodo_pago_id: number
          monto: number
          monto_recibido: number | null
          motivo_anulacion: string | null
          numero_comensal: number | null
          order_id: number
          propina: number
          referencia_externa: string | null
          registrado_por: string | null
          sucursal_id: number
          tipo_transaccion: string
          turno_caja_id: number | null
        }
        ComputedFields: never
        Insert: {
          anulado_en?: string | null
          anulado_por?: string | null
          cambio_entregado?: number
          created_at?: string
          estado?: string
          id?: never
          metodo_pago_id: number
          monto: number
          monto_recibido?: number | null
          motivo_anulacion?: string | null
          numero_comensal?: number | null
          order_id: number
          propina?: number
          referencia_externa?: string | null
          registrado_por?: string | null
          sucursal_id?: number
          tipo_transaccion?: string
          turno_caja_id?: number | null
        }
        Update: {
          anulado_en?: string | null
          anulado_por?: string | null
          cambio_entregado?: number
          created_at?: string
          estado?: string
          id?: never
          metodo_pago_id?: number
          monto?: number
          monto_recibido?: number | null
          motivo_anulacion?: string | null
          numero_comensal?: number | null
          order_id?: number
          propina?: number
          referencia_externa?: string | null
          registrado_por?: string | null
          sucursal_id?: number
          tipo_transaccion?: string
          turno_caja_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "pagos_pedido_anulado_por_fkey"
            columns: ["anulado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "pagos_pedido_metodo_pago_id_fkey"
            columns: ["metodo_pago_id"]
            isOneToOne: false
            referencedRelation: "metodos_pago"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pagos_pedido_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pagos_pedido_registrado_por_fkey"
            columns: ["registrado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "pagos_pedido_turno_caja_id_fkey"
            columns: ["turno_caja_id"]
            isOneToOne: false
            referencedRelation: "turnos_caja"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pagos_pedido_turno_caja_id_fkey"
            columns: ["turno_caja_id"]
            isOneToOne: false
            referencedRelation: "v_mi_turno_caja_actual"
            referencedColumns: ["id"]
          },
        ]
      }
      perfiles: {
        Row: {
          activo: boolean
          created_at: string
          debe_cambiar_clave: boolean
          email: string | null
          nombre_completo: string
          rol: string
          telefono: string | null
          tipo_cuenta: string
          updated_at: string
          usuario_id: string
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          created_at?: string
          debe_cambiar_clave?: boolean
          email?: string | null
          nombre_completo?: string
          rol?: string
          telefono?: string | null
          tipo_cuenta?: string
          updated_at?: string
          usuario_id: string
        }
        Update: {
          activo?: boolean
          created_at?: string
          debe_cambiar_clave?: boolean
          email?: string | null
          nombre_completo?: string
          rol?: string
          telefono?: string | null
          tipo_cuenta?: string
          updated_at?: string
          usuario_id?: string
        }
        Relationships: []
      }
      producto_fotos: {
        Row: {
          id: number
          producto_id: number | null
          url: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          producto_id?: number | null
          url: string
        }
        Update: {
          id?: never
          producto_id?: number | null
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "producto_fotos_producto_id_fkey"
            columns: ["producto_id"]
            isOneToOne: false
            referencedRelation: "productos"
            referencedColumns: ["id"]
          },
        ]
      }
      producto_modificadores: {
        Row: {
          cantidad_maxima: number | null
          created_at: string | null
          modificador_id: number
          producto_id: number
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          cantidad_maxima?: number | null
          created_at?: string | null
          modificador_id: number
          producto_id: number
          updated_at?: string | null
        }
        Update: {
          cantidad_maxima?: number | null
          created_at?: string | null
          modificador_id?: number
          producto_id?: number
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "producto_modificadores_modificador_id_fkey"
            columns: ["modificador_id"]
            isOneToOne: false
            referencedRelation: "modificadores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "producto_modificadores_producto_id_fkey"
            columns: ["producto_id"]
            isOneToOne: false
            referencedRelation: "productos"
            referencedColumns: ["id"]
          },
        ]
      }
      producto_variantes: {
        Row: {
          costo: number | null
          created_at: string | null
          descuento: number | null
          disponible: boolean | null
          embalaje: string | null
          id: number
          nombre: string
          precio: number
          producto_id: number | null
          sku: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          costo?: number | null
          created_at?: string | null
          descuento?: number | null
          disponible?: boolean | null
          embalaje?: string | null
          id?: never
          nombre: string
          precio: number
          producto_id?: number | null
          sku?: string | null
          updated_at?: string | null
        }
        Update: {
          costo?: number | null
          created_at?: string | null
          descuento?: number | null
          disponible?: boolean | null
          embalaje?: string | null
          id?: never
          nombre?: string
          precio?: number
          producto_id?: number | null
          sku?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "producto_variantes_producto_id_fkey"
            columns: ["producto_id"]
            isOneToOne: false
            referencedRelation: "productos"
            referencedColumns: ["id"]
          },
        ]
      }
      productos: {
        Row: {
          categoria_id: number | null
          controla_inventario: boolean
          costo: number | null
          created_at: string | null
          descripcion: string | null
          descuento: number | null
          disponible: boolean | null
          embalaje: string | null
          estacion_cocina_id: number | null
          id: number
          nombre: string
          orden: number | null
          precio: number | null
          price_type: string
          sku: string | null
          tiempo_preparacion_min: number | null
          updated_at: string | null
          visible: boolean | null
          visible_menu_web: boolean
          visible_pos: boolean
        }
        ComputedFields: never
        Insert: {
          categoria_id?: number | null
          controla_inventario?: boolean
          costo?: number | null
          created_at?: string | null
          descripcion?: string | null
          descuento?: number | null
          disponible?: boolean | null
          embalaje?: string | null
          estacion_cocina_id?: number | null
          id?: never
          nombre: string
          orden?: number | null
          precio?: number | null
          price_type: string
          sku?: string | null
          tiempo_preparacion_min?: number | null
          updated_at?: string | null
          visible?: boolean | null
          visible_menu_web?: boolean
          visible_pos?: boolean
        }
        Update: {
          categoria_id?: number | null
          controla_inventario?: boolean
          costo?: number | null
          created_at?: string | null
          descripcion?: string | null
          descuento?: number | null
          disponible?: boolean | null
          embalaje?: string | null
          estacion_cocina_id?: number | null
          id?: never
          nombre?: string
          orden?: number | null
          precio?: number | null
          price_type?: string
          sku?: string | null
          tiempo_preparacion_min?: number | null
          updated_at?: string | null
          visible?: boolean | null
          visible_menu_web?: boolean
          visible_pos?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "productos_categoria_id_fkey"
            columns: ["categoria_id"]
            isOneToOne: false
            referencedRelation: "categorias"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "productos_estacion_cocina_id_fkey"
            columns: ["estacion_cocina_id"]
            isOneToOne: false
            referencedRelation: "estaciones_cocina"
            referencedColumns: ["id"]
          },
        ]
      }
      programas_lealtad: {
        Row: {
          activo: boolean
          created_at: string
          dias_expiracion: number | null
          id: number
          minimo_compra_para_acumular: number
          nombre: string
          puntos_por_unidad_monetaria: number
          sucursal_id: number
          updated_at: string
          updated_by: string | null
          valor_monetario_por_punto: number
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          created_at?: string
          dias_expiracion?: number | null
          id?: number
          minimo_compra_para_acumular?: number
          nombre?: string
          puntos_por_unidad_monetaria?: number
          sucursal_id?: number
          updated_at?: string
          updated_by?: string | null
          valor_monetario_por_punto?: number
        }
        Update: {
          activo?: boolean
          created_at?: string
          dias_expiracion?: number | null
          id?: number
          minimo_compra_para_acumular?: number
          nombre?: string
          puntos_por_unidad_monetaria?: number
          sucursal_id?: number
          updated_at?: string
          updated_by?: string | null
          valor_monetario_por_punto?: number
        }
        Relationships: [
          {
            foreignKeyName: "programas_lealtad_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
        ]
      }
      proveedores: {
        Row: {
          activo: boolean
          contacto_nombre: string | null
          created_at: string
          dias_credito: number
          email: string | null
          id: number
          nombre: string
          notas: string | null
          razon_social: string | null
          rfc: string | null
          sucursal_id: number
          telefono: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          contacto_nombre?: string | null
          created_at?: string
          dias_credito?: number
          email?: string | null
          id?: never
          nombre: string
          notas?: string | null
          razon_social?: string | null
          rfc?: string | null
          sucursal_id?: number
          telefono?: string | null
          updated_at?: string
        }
        Update: {
          activo?: boolean
          contacto_nombre?: string | null
          created_at?: string
          dias_credito?: number
          email?: string | null
          id?: never
          nombre?: string
          notas?: string | null
          razon_social?: string | null
          rfc?: string | null
          sucursal_id?: number
          telefono?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      recetas: {
        Row: {
          activo: boolean
          cantidad_rendimiento: number
          costo_calculado: number
          created_at: string
          id: number
          modificador_id: number | null
          notas_preparacion: string | null
          producto_id: number | null
          subproducto_id: number | null
          sucursal_id: number
          updated_at: string
          variante_id: number | null
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          cantidad_rendimiento?: number
          costo_calculado?: number
          created_at?: string
          id?: never
          modificador_id?: number | null
          notas_preparacion?: string | null
          producto_id?: number | null
          subproducto_id?: number | null
          sucursal_id?: number
          updated_at?: string
          variante_id?: number | null
        }
        Update: {
          activo?: boolean
          cantidad_rendimiento?: number
          costo_calculado?: number
          created_at?: string
          id?: never
          modificador_id?: number | null
          notas_preparacion?: string | null
          producto_id?: number | null
          subproducto_id?: number | null
          sucursal_id?: number
          updated_at?: string
          variante_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "recetas_modificador_id_fkey"
            columns: ["modificador_id"]
            isOneToOne: false
            referencedRelation: "modificadores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recetas_producto_id_fkey"
            columns: ["producto_id"]
            isOneToOne: false
            referencedRelation: "productos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recetas_subproducto_id_fkey"
            columns: ["subproducto_id"]
            isOneToOne: false
            referencedRelation: "subproductos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recetas_variante_id_fkey"
            columns: ["variante_id"]
            isOneToOne: false
            referencedRelation: "producto_variantes"
            referencedColumns: ["id"]
          },
        ]
      }
      recompensas_lealtad: {
        Row: {
          activo: boolean
          created_at: string
          descripcion: string | null
          id: number
          nombre: string
          orden: number
          producto_id: number | null
          puntos_requeridos: number
          stock_disponible: number | null
          sucursal_id: number
          tipo_beneficio: string
          updated_at: string
          valor_beneficio: number
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          created_at?: string
          descripcion?: string | null
          id?: number
          nombre: string
          orden?: number
          producto_id?: number | null
          puntos_requeridos: number
          stock_disponible?: number | null
          sucursal_id?: number
          tipo_beneficio: string
          updated_at?: string
          valor_beneficio: number
        }
        Update: {
          activo?: boolean
          created_at?: string
          descripcion?: string | null
          id?: number
          nombre?: string
          orden?: number
          producto_id?: number | null
          puntos_requeridos?: number
          stock_disponible?: number | null
          sucursal_id?: number
          tipo_beneficio?: string
          updated_at?: string
          valor_beneficio?: number
        }
        Relationships: [
          {
            foreignKeyName: "recompensas_lealtad_producto_id_fkey"
            columns: ["producto_id"]
            isOneToOne: false
            referencedRelation: "productos"
            referencedColumns: ["id"]
          },
        ]
      }
      registros_auditoria: {
        Row: {
          accion: string
          actor_usuario_id: string | null
          created_at: string
          datos_anteriores: Json | null
          datos_nuevos: Json | null
          id: number
          motivo: string | null
          registro_id: string
          rol_actor: string | null
          tabla: string
        }
        ComputedFields: never
        Insert: {
          accion: string
          actor_usuario_id?: string | null
          created_at?: string
          datos_anteriores?: Json | null
          datos_nuevos?: Json | null
          id?: number
          motivo?: string | null
          registro_id: string
          rol_actor?: string | null
          tabla: string
        }
        Update: {
          accion?: string
          actor_usuario_id?: string | null
          created_at?: string
          datos_anteriores?: Json | null
          datos_nuevos?: Json | null
          id?: number
          motivo?: string | null
          registro_id?: string
          rol_actor?: string | null
          tabla?: string
        }
        Relationships: [
          {
            foreignKeyName: "registros_auditoria_actor_usuario_id_fkey"
            columns: ["actor_usuario_id"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
        ]
      }
      rutas_reparto: {
        Row: {
          asignado_en: string
          asignado_por: string | null
          created_at: string
          distancia_km: number | null
          entregado_en: string | null
          estado: string
          id: number
          observaciones: string | null
          order_id: number
          repartidor_id: string
          salio_en: string | null
          sucursal_id: number
          updated_at: string
          zona_entrega_id: number | null
        }
        ComputedFields: never
        Insert: {
          asignado_en?: string
          asignado_por?: string | null
          created_at?: string
          distancia_km?: number | null
          entregado_en?: string | null
          estado?: string
          id?: number
          observaciones?: string | null
          order_id: number
          repartidor_id: string
          salio_en?: string | null
          sucursal_id?: number
          updated_at?: string
          zona_entrega_id?: number | null
        }
        Update: {
          asignado_en?: string
          asignado_por?: string | null
          created_at?: string
          distancia_km?: number | null
          entregado_en?: string | null
          estado?: string
          id?: number
          observaciones?: string | null
          order_id?: number
          repartidor_id?: string
          salio_en?: string | null
          sucursal_id?: number
          updated_at?: string
          zona_entrega_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "rutas_reparto_asignado_por_fkey"
            columns: ["asignado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "rutas_reparto_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rutas_reparto_repartidor_id_fkey"
            columns: ["repartidor_id"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "rutas_reparto_zona_entrega_id_fkey"
            columns: ["zona_entrega_id"]
            isOneToOne: false
            referencedRelation: "zonas_entrega"
            referencedColumns: ["id"]
          },
        ]
      }
      subproductos: {
        Row: {
          activo: boolean
          costo_unitario: number
          created_at: string
          id: number
          nombre: string
          rendimiento_lote: number
          stock_actual: number
          stock_minimo: number
          sucursal_id: number
          unidad_medida: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activo?: boolean
          costo_unitario?: number
          created_at?: string
          id?: never
          nombre: string
          rendimiento_lote?: number
          stock_actual?: number
          stock_minimo?: number
          sucursal_id?: number
          unidad_medida: string
          updated_at?: string
        }
        Update: {
          activo?: boolean
          costo_unitario?: number
          created_at?: string
          id?: never
          nombre?: string
          rendimiento_lote?: number
          stock_actual?: number
          stock_minimo?: number
          sucursal_id?: number
          unidad_medida?: string
          updated_at?: string
        }
        Relationships: []
      }
      tickets: {
        Row: {
          created_at: string | null
          enviado_en: string | null
          estacion_cocina_id: number | null
          estado_impresion: string
          id: number
          impreso: boolean | null
          impreso_en: string | null
          intentos_impresion: number
          order_id: number | null
          payload_resumen: NonNullable<Json>
          reclamado_en: string | null
          reclamado_por: string | null
          ronda: number
          tipo: string
          transporte_usado: string | null
          ultimo_error: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          enviado_en?: string | null
          estacion_cocina_id?: number | null
          estado_impresion?: string
          id?: never
          impreso?: boolean | null
          impreso_en?: string | null
          intentos_impresion?: number
          order_id?: number | null
          payload_resumen?: NonNullable<Json>
          reclamado_en?: string | null
          reclamado_por?: string | null
          ronda?: number
          tipo: string
          transporte_usado?: string | null
          ultimo_error?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string | null
          enviado_en?: string | null
          estacion_cocina_id?: number | null
          estado_impresion?: string
          id?: never
          impreso?: boolean | null
          impreso_en?: string | null
          intentos_impresion?: number
          order_id?: number | null
          payload_resumen?: NonNullable<Json>
          reclamado_en?: string | null
          reclamado_por?: string | null
          ronda?: number
          tipo?: string
          transporte_usado?: string | null
          ultimo_error?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tickets_estacion_cocina_id_fkey"
            columns: ["estacion_cocina_id"]
            isOneToOne: false
            referencedRelation: "estaciones_cocina"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tickets_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tickets_reclamado_por_fkey"
            columns: ["reclamado_por"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
        ]
      }
      tipos_servicio: {
        Row: {
          id: number
          nombre: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          nombre: string
        }
        Update: {
          id?: never
          nombre?: string
        }
        Relationships: []
      }
      turnos: {
        Row: {
          hora_fin: string | null
          hora_inicio: string | null
          id: number
          nombre: string
        }
        ComputedFields: never
        Insert: {
          hora_fin?: string | null
          hora_inicio?: string | null
          id?: never
          nombre: string
        }
        Update: {
          hora_fin?: string | null
          hora_inicio?: string | null
          id?: never
          nombre?: string
        }
        Relationships: []
      }
      turnos_caja: {
        Row: {
          abierto_en: string
          caja_id: number
          cerrado_en: string | null
          created_at: string
          desglose_denominaciones: NonNullable<Json>
          diferencia_efectivo: number | null
          efectivo_contado: number | null
          efectivo_esperado: number
          estado: string
          id: number
          monto_apertura: number
          observaciones_cierre: string | null
          sucursal_id: number
          tarjeta_contada: number | null
          total_egresos_manuales: number
          total_ingresos_manuales: number
          total_propinas: number
          total_reembolsos_efectivo: number
          total_ventas_efectivo: number
          total_ventas_tarjeta: number
          total_ventas_transferencia: number
          transferencia_contada: number | null
          turno_catalogo_id: number | null
          updated_at: string
          usuario_apertura_id: string
          usuario_cierre_id: string | null
        }
        ComputedFields: never
        Insert: {
          abierto_en?: string
          caja_id: number
          cerrado_en?: string | null
          created_at?: string
          desglose_denominaciones?: NonNullable<Json>
          diferencia_efectivo?: number | null
          efectivo_contado?: number | null
          efectivo_esperado?: number
          estado?: string
          id?: never
          monto_apertura?: number
          observaciones_cierre?: string | null
          sucursal_id?: number
          tarjeta_contada?: number | null
          total_egresos_manuales?: number
          total_ingresos_manuales?: number
          total_propinas?: number
          total_reembolsos_efectivo?: number
          total_ventas_efectivo?: number
          total_ventas_tarjeta?: number
          total_ventas_transferencia?: number
          transferencia_contada?: number | null
          turno_catalogo_id?: number | null
          updated_at?: string
          usuario_apertura_id: string
          usuario_cierre_id?: string | null
        }
        Update: {
          abierto_en?: string
          caja_id?: number
          cerrado_en?: string | null
          created_at?: string
          desglose_denominaciones?: NonNullable<Json>
          diferencia_efectivo?: number | null
          efectivo_contado?: number | null
          efectivo_esperado?: number
          estado?: string
          id?: never
          monto_apertura?: number
          observaciones_cierre?: string | null
          sucursal_id?: number
          tarjeta_contada?: number | null
          total_egresos_manuales?: number
          total_ingresos_manuales?: number
          total_propinas?: number
          total_reembolsos_efectivo?: number
          total_ventas_efectivo?: number
          total_ventas_tarjeta?: number
          total_ventas_transferencia?: number
          transferencia_contada?: number | null
          turno_catalogo_id?: number | null
          updated_at?: string
          usuario_apertura_id?: string
          usuario_cierre_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "turnos_caja_caja_id_fkey"
            columns: ["caja_id"]
            isOneToOne: false
            referencedRelation: "cajas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "turnos_caja_turno_catalogo_id_fkey"
            columns: ["turno_catalogo_id"]
            isOneToOne: false
            referencedRelation: "turnos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "turnos_caja_usuario_apertura_id_fkey"
            columns: ["usuario_apertura_id"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
          {
            foreignKeyName: "turnos_caja_usuario_cierre_id_fkey"
            columns: ["usuario_cierre_id"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
        ]
      }
      ubicaciones_repartidores: {
        Row: {
          id: number
          latitud: number
          longitud: number
          order_id: number | null
          precision_metros: number | null
          registrado_en: string
          repartidor_id: string
          sucursal_id: number
          velocidad_kmh: number | null
        }
        ComputedFields: never
        Insert: {
          id?: number
          latitud: number
          longitud: number
          order_id?: number | null
          precision_metros?: number | null
          registrado_en?: string
          repartidor_id: string
          sucursal_id?: number
          velocidad_kmh?: number | null
        }
        Update: {
          id?: number
          latitud?: number
          longitud?: number
          order_id?: number | null
          precision_metros?: number | null
          registrado_en?: string
          repartidor_id?: string
          sucursal_id?: number
          velocidad_kmh?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "ubicaciones_repartidores_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ubicaciones_repartidores_repartidor_id_fkey"
            columns: ["repartidor_id"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
        ]
      }
      zonas: {
        Row: {
          activa: boolean
          created_at: string
          descripcion: string | null
          id: number
          nombre: string
          orden_visual: number
          sucursal_id: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activa?: boolean
          created_at?: string
          descripcion?: string | null
          id?: number
          nombre: string
          orden_visual?: number
          sucursal_id?: number
          updated_at?: string
        }
        Update: {
          activa?: boolean
          created_at?: string
          descripcion?: string | null
          id?: number
          nombre?: string
          orden_visual?: number
          sucursal_id?: number
          updated_at?: string
        }
        Relationships: []
      }
      zonas_entrega: {
        Row: {
          activa: boolean
          costo_envio: number
          created_at: string
          envio_gratis_desde: number | null
          id: number
          nombre: string
          orden: number
          pedido_minimo: number
          poligono_geojson: Json | null
          radio_max_km: number
          radio_min_km: number
          sucursal_id: number
          tiempo_estimado_min: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activa?: boolean
          costo_envio?: number
          created_at?: string
          envio_gratis_desde?: number | null
          id?: number
          nombre: string
          orden?: number
          pedido_minimo?: number
          poligono_geojson?: Json | null
          radio_max_km: number
          radio_min_km?: number
          sucursal_id?: number
          tiempo_estimado_min?: number
          updated_at?: string
        }
        Update: {
          activa?: boolean
          costo_envio?: number
          created_at?: string
          envio_gratis_desde?: number | null
          id?: number
          nombre?: string
          orden?: number
          pedido_minimo?: number
          poligono_geojson?: Json | null
          radio_max_km?: number
          radio_min_km?: number
          sucursal_id?: number
          tiempo_estimado_min?: number
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      v_cola_kds: {
        Row: {
          adicional: boolean | null
          cantidad: number | null
          estacion_cocina_id: number | null
          estacion_codigo: string | null
          estacion_color: string | null
          estacion_nombre: string | null
          estado_cocina: string | null
          fecha_creacion: string | null
          iniciado_en: string | null
          item_id: number | null
          listo_en: string | null
          mesa_id: number | null
          mesa_nombre: string | null
          mesa_numero: string | null
          nombre_producto: string | null
          nota: string | null
          nota_general: string | null
          numero_mesa: string | null
          numero_orden: number | null
          order_id: number | null
          producto_id: number | null
          ronda: number | null
          tiempo_preparacion_min: number | null
          tipo_servicio_id: number | null
          tipo_servicio_nombre: string | null
          zona_nombre: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_producto_id_fkey"
            columns: ["producto_id"]
            isOneToOne: false
            referencedRelation: "productos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_mesa_id_fkey"
            columns: ["mesa_id"]
            isOneToOne: false
            referencedRelation: "mesas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_tipo_servicio_id_fkey"
            columns: ["tipo_servicio_id"]
            isOneToOne: false
            referencedRelation: "tipos_servicio"
            referencedColumns: ["id"]
          },
        ]
      }
      v_margenes_productos: {
        Row: {
          costo_ventas: number | null
          fecha_operativa: string | null
          ingreso_neto: number | null
          margen_bruto_pct: number | null
          nombre_producto: string | null
          producto_id: number | null
          sucursal_id: number | null
          unidades_vendidas: number | null
          utilidad_bruta: number | null
          variante_id: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "order_items_producto_id_fkey"
            columns: ["producto_id"]
            isOneToOne: false
            referencedRelation: "productos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_variante_id_fkey"
            columns: ["variante_id"]
            isOneToOne: false
            referencedRelation: "producto_variantes"
            referencedColumns: ["id"]
          },
        ]
      }
      v_mi_turno_caja_actual: {
        Row: {
          abierto_en: string | null
          caja_codigo: string | null
          caja_id: number | null
          caja_nombre: string | null
          estado: string | null
          id: number | null
          monto_apertura: number | null
          movimientos_count: number | null
          pagos_count: number | null
          sucursal_id: number | null
          turno_catalogo_id: number | null
          turno_nombre: string | null
          usuario_apertura_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "turnos_caja_caja_id_fkey"
            columns: ["caja_id"]
            isOneToOne: false
            referencedRelation: "cajas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "turnos_caja_turno_catalogo_id_fkey"
            columns: ["turno_catalogo_id"]
            isOneToOne: false
            referencedRelation: "turnos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "turnos_caja_usuario_apertura_id_fkey"
            columns: ["usuario_apertura_id"]
            isOneToOne: false
            referencedRelation: "perfiles"
            referencedColumns: ["usuario_id"]
          },
        ]
      }
      v_resumen_ventas_diarias: {
        Row: {
          fecha_operativa: string | null
          ingreso_cobrado_real: number | null
          ingreso_neto_cobrado: number | null
          ordenes_canceladas: number | null
          ordenes_pagadas: number | null
          ordenes_parciales: number | null
          ordenes_pendientes_cobro: number | null
          ordenes_reembolsadas: number | null
          ordenes_totales: number | null
          subtotal_bruto: number | null
          sucursal_id: number | null
          tipo_servicio_id: number | null
          tipo_servicio_nombre: string | null
          total_descuentos: number | null
          total_propinas: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "orders_tipo_servicio_id_fkey"
            columns: ["tipo_servicio_id"]
            isOneToOne: false
            referencedRelation: "tipos_servicio"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      abrir_turno_caja_v1: {
        Args: {
          p_caja_id: number
          p_monto_apertura: number
          p_turno_catalogo_id?: number
        }
        Returns: Json
      }
      accept_order_request: {
        Args: {
          p_metodo_pago_id: number
          p_request_id: number
          p_turno_id?: number
        }
        Returns: Json
      }
      actualizar_configuracion_operativa_v1: {
        Args: {
          p_mensaje_cierre_qr?: string
          p_pedidos_qr_activos?: boolean
          p_pedidos_web_activos?: boolean
        }
        Returns: Json
      }
      actualizar_coordenadas_local_v1: {
        Args: { p_latitud: number; p_longitud: number }
        Returns: Json
      }
      actualizar_estado_entrega_repartidor_v1: {
        Args: {
          p_motivo_fallo?: string
          p_nuevo_estado: string
          p_order_id: number
        }
        Returns: Json
      }
      actualizar_estado_pago_masivo_v1: {
        Args: { p_estado_pago: string; p_order_ids: number[] }
        Returns: Json
      }
      actualizar_estado_pago_orden_v1: {
        Args: {
          p_estado_pago: string
          p_metodo_pago_id?: number
          p_order_id: number
          p_propina?: number
        }
        Returns: Json
      }
      actualizar_estado_pedido_masivo_v1: {
        Args: { p_estado_pedido: string; p_order_ids: number[] }
        Returns: Json
      }
      actualizar_estado_pedido_v1: {
        Args: { p_estado_pedido: string; p_order_id: number }
        Returns: Json
      }
      actualizar_mi_perfil_cliente_v1: {
        Args: {
          p_direccion?: string
          p_fecha_nacimiento?: string
          p_nombre: string
          p_referencias_habituales?: string
          p_telefono?: string
        }
        Returns: Json
      }
      actualizar_mi_perfil_personal_v1: {
        Args: { p_nombre_completo: string; p_telefono?: string }
        Returns: Json
      }
      admin_actualizar_config_domicilio_v1: {
        Args: {
          p_avisar_distancia_mayor_km?: number
          p_envio_gratis_desde_fijo?: number
          p_modo_cobertura_envio: string
          p_nota_envio?: string
          p_pedido_minimo_envio_fijo?: number
          p_tarifa_envio_fija?: number
          p_tiempo_domicilio_max?: number
          p_tiempo_domicilio_min?: number
          p_tiempo_estimado_llevar_min?: number
        }
        Returns: Json
      }
      admin_actualizar_config_pago_v1: {
        Args: {
          p_beneficiario: string
          p_clabe: string
          p_institucion: string
          p_instrucciones?: string
          p_transferencia_activa: boolean
        }
        Returns: Json
      }
      admin_actualizar_horarios_v1: {
        Args: { p_horarios_json: Json; p_zona_horaria?: string }
        Returns: Json
      }
      admin_actualizar_producto_v1: {
        Args: { p_producto: Json; p_producto_id: number; p_variantes?: Json }
        Returns: Json
      }
      admin_ajustar_puntos_cliente_v1: {
        Args: { p_cliente_id: number; p_descripcion: string; p_puntos: number }
        Returns: Json
      }
      admin_configurar_lealtad_v1: {
        Args: {
          p_activo?: boolean
          p_minimo_compra_para_acumular: number
          p_nombre: string
          p_puntos_por_unidad_monetaria: number
          p_valor_monetario_por_punto: number
        }
        Returns: Json
      }
      admin_confirmar_pago_solicitud_v1: {
        Args: { p_request_id: number }
        Returns: Json
      }
      admin_crear_producto_v1: {
        Args: { p_producto: Json; p_variantes?: Json }
        Returns: Json
      }
      admin_existe_email_perfil_v1: {
        Args: { p_email: string }
        Returns: boolean
      }
      admin_gestionar_cupon_v1: {
        Args: {
          p_accion: string
          p_activo?: boolean
          p_codigo?: string
          p_cupon_id?: number
          p_descripcion?: string
          p_descuento_maximo?: number
          p_monto_minimo_compra?: number
          p_nombre?: string
          p_solo_primera_compra?: boolean
          p_tipo_descuento?: string
          p_tipo_servicio_id?: number
          p_usos_maximos_globales?: number
          p_usos_maximos_por_cliente?: number
          p_valido_desde?: string
          p_valido_hasta?: string
          p_valor?: number
        }
        Returns: Json
      }
      admin_gestionar_mesa_v1: {
        Args: { p_accion: string; p_mesa_id?: number; p_payload?: Json }
        Returns: Json
      }
      admin_gestionar_personal_v1: {
        Args: {
          p_accion: string
          p_activo?: boolean
          p_actor_id: string
          p_rol?: string
          p_target_id: string
        }
        Returns: Json
      }
      admin_gestionar_recompensa_lealtad_v1: {
        Args: {
          p_accion: string
          p_activo?: boolean
          p_descripcion?: string
          p_nombre?: string
          p_orden?: number
          p_puntos_requeridos?: number
          p_recompensa_id?: number
          p_stock_disponible?: number
          p_tipo_beneficio?: string
          p_valor_beneficio?: number
        }
        Returns: Json
      }
      admin_gestionar_zona_entrega_v1: {
        Args: {
          p_accion: string
          p_activa?: boolean
          p_costo_envio?: number
          p_envio_gratis_desde?: number
          p_nombre?: string
          p_orden?: number
          p_pedido_minimo?: number
          p_radio_max_km?: number
          p_radio_min_km?: number
          p_tiempo_estimado_min?: number
          p_zona_id?: number
        }
        Returns: Json
      }
      admin_guardar_modificador_v1: {
        Args: { p_modificador_id?: number; p_payload?: Json }
        Returns: Json
      }
      admin_obtener_config_pago_v1: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_obtener_costos_catalogo_v1: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      agregar_items_orden_v1: {
        Args: {
          p_batch_request_id?: string
          p_items: Json
          p_nota_general?: string
          p_order_id: number
          p_propina?: number
        }
        Returns: Json
      }
      ajustar_cantidad_item_orden_v1: {
        Args: {
          p_item_id: number
          p_motivo?: string
          p_nueva_cantidad: number
          p_order_id: number
        }
        Returns: Json
      }
      anular_descuento_orden_v1: {
        Args: {
          p_descuento_id: number
          p_motivo: string
          p_pin?: string
          p_supervisor_id?: string
        }
        Returns: Json
      }
      anular_pago_pedido_v1: {
        Args: {
          p_motivo: string
          p_pago_id: number
          p_pin?: string
          p_supervisor_id?: string
          p_turno_caja_id?: number
        }
        Returns: Json
      }
      aplicar_cupon_orden_v1: {
        Args: { p_codigo: string; p_order_id: number }
        Returns: Json
      }
      aplicar_descuento_orden_v1: {
        Args: {
          p_etiqueta: string
          p_motivo: string
          p_order_id: number
          p_pin?: string
          p_supervisor_id?: string
          p_tipo: string
          p_valor?: number
        }
        Returns: Json
      }
      asignar_repartidor_orden_v1: {
        Args: {
          p_observaciones?: string
          p_order_id: number
          p_repartidor_id: string
        }
        Returns: Json
      }
      calificar_pedido_v1: {
        Args: {
          p_comentario?: string
          p_order_id: number
          p_puntuacion_comida?: number
          p_puntuacion_entrega?: number
          p_puntuacion_general: number
          p_puntuacion_servicio?: number
        }
        Returns: Json
      }
      cambiar_disponibilidad_item_catalogo_v1: {
        Args: { p_disponible: boolean; p_entidad: string; p_id: number }
        Returns: Json
      }
      cambiar_estado_mesa_manual_v1: {
        Args: { p_estado: string; p_mesa_id: number }
        Returns: Json
      }
      cambiar_servicio_o_mesa_orden_v1: {
        Args: {
          p_accuracy?: number
          p_direccion_entrega?: string
          p_latitude?: number
          p_longitude?: number
          p_mesa_id?: number
          p_numero_comensales?: number
          p_numero_mesa?: string
          p_order_id: number
          p_referencias?: string
          p_tipo_servicio_id: number
        }
        Returns: Json
      }
      cancelar_item_orden_v1: {
        Args: { p_item_id: number; p_motivo?: string; p_order_id: number }
        Returns: Json
      }
      cancelar_orden_auditada_v1: {
        Args: {
          p_motivo: string
          p_order_id: number
          p_pin?: string
          p_reembolsar_efectivo?: boolean
          p_supervisor_id?: string
          p_turno_caja_id?: number
        }
        Returns: Json
      }
      cancelar_orden_v1: {
        Args: {
          p_motivo_cancelacion?: string
          p_nota_general?: string
          p_order_id: number
        }
        Returns: Json
      }
      canjear_recompensa_lealtad_v1: {
        Args: { p_recompensa_id: number }
        Returns: Json
      }
      cerrar_conteo_fisico_v1: { Args: { p_conteo_id: number }; Returns: Json }
      cerrar_turno_caja_v1: {
        Args: {
          p_desglose?: Json
          p_efectivo_contado: number
          p_observaciones?: string
          p_tarjeta_contada?: number
          p_transferencia_contada?: number
          p_turno_caja_id: number
        }
        Returns: Json
      }
      cobrar_ordenes_masivo_v1: {
        Args: {
          p_cerrar_ordenes?: boolean
          p_order_ids: number[]
          p_turno_caja_id?: number
        }
        Returns: Json
      }
      completar_primer_cambio_clave_v1: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      configurar_pin_supervisor_v1: {
        Args: { p_pin: string; p_target_usuario_id?: string }
        Returns: Json
      }
      confirmar_compra_insumos_v1: {
        Args: { p_compra_id: number }
        Returns: Json
      }
      confirmar_ticket_impreso_v1: {
        Args: {
          p_resultado?: string
          p_ticket_ids: number[]
          p_transporte?: string
        }
        Returns: Json
      }
      cotizar_envio_entrega_v1: {
        Args: { p_latitud: number; p_longitud: number; p_subtotal?: number }
        Returns: Json
      }
      create_public_order_request_v1: {
        Args: {
          p_client_info: Json
          p_codigo_cupon?: string
          p_direccion_entrega: string
          p_idempotency_key?: string
          p_items: Json
          p_location: Json
          p_mesa_token?: string
          p_metodo_pago_id: number
          p_nota_general: string
          p_numero_mesa: string
          p_referencias: string
          p_tipo_servicio_id: number
        }
        Returns: Json
      }
      descontar_inventario_orden_v1: {
        Args: { p_order_id: number }
        Returns: Json
      }
      estado_mi_pin_supervisor_v1: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      gestionar_caja_v1: {
        Args: {
          p_accion: string
          p_activo?: boolean
          p_caja_id?: number
          p_codigo?: string
          p_nombre?: string
        }
        Returns: Json
      }
      get_next_order_number: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      get_public_delivery_config: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_public_payment_config: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      guardar_receta_v1: {
        Args: { p_items?: Json; p_payload: Json }
        Returns: Json
      }
      kds_avanzar_estado_item_v1: {
        Args: {
          p_motivo?: string
          p_nuevo_estado: string
          p_order_item_id: number
        }
        Returns: Json
      }
      kds_avanzar_ronda_estacion_v1: {
        Args: {
          p_estacion_codigo: string
          p_motivo?: string
          p_nuevo_estado: string
          p_order_id: number
          p_ronda: number
        }
        Returns: Json
      }
      listar_ordenes_cursor_v1: {
        Args: {
          p_cursor_fecha?: string
          p_cursor_id?: number
          p_estado_entrega?: string
          p_estado_pedido?: string
          p_limit?: number
          p_tipo_servicio_id?: number
        }
        Returns: Json
      }
      listar_repartidores_activos_v1: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      listar_supervisores_autorizadores_v1: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      obtener_arqueos_caja_v1: {
        Args: {
          p_fecha_fin?: string
          p_fecha_inicio?: string
          p_limit?: number
        }
        Returns: Json
      }
      obtener_cola_kds_v1: {
        Args: { p_estacion_codigo?: string; p_incluir_servidos?: boolean }
        Returns: Json
      }
      obtener_detalle_financiero_orden_v1: {
        Args: { p_order_id: number }
        Returns: Json
      }
      obtener_insumos_merma_v1: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      obtener_margenes_productos_v1: {
        Args: { p_fecha_fin?: string; p_fecha_inicio?: string }
        Returns: Json
      }
      obtener_mi_turno_caja_actual_v1: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      obtener_qr_mesas_v1: { Args: { p_mesa_id?: number }; Returns: Json }
      obtener_resumen_lealtad_cliente_v1: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      obtener_resumen_ventas_v1: {
        Args: { p_fecha_fin?: string; p_fecha_inicio?: string }
        Returns: Json
      }
      orders_create_v1:
        | {
            Args: {
              p_client_request_id: string
              p_cliente_id: number
              p_items: Json
              p_metodo_pago_id: number
              p_propina: number
              p_tipo_servicio_id: number
              p_turno_id: number
            }
            Returns: Json
          }
        | {
            Args: {
              p_client_request_id: string
              p_cliente_id: number
              p_direccion_entrega: string
              p_items: Json
              p_mesa_id?: number
              p_metodo_pago_id: number
              p_nota_general: string
              p_numero_comensales?: number
              p_numero_mesa: string
              p_propina: number
              p_referencias: string
              p_tipo_servicio_id: number
              p_turno_id: number
            }
            Returns: Json
          }
      rechazar_solicitud_pedido_v1: {
        Args: { p_motivo_rechazo?: string; p_request_id: number }
        Returns: Json
      }
      reclamar_tickets_impresion_v1: {
        Args: {
          p_estacion_codigo?: string
          p_lease_seconds?: number
          p_limit?: number
          p_tipos?: string[]
        }
        Returns: Json
      }
      reencolar_ticket_impresion_v1: {
        Args: { p_ticket_id: number }
        Returns: Json
      }
      registrar_merma_cocina_v1: {
        Args: { p_cantidad: number; p_insumo_id: number; p_motivo: string }
        Returns: Json
      }
      registrar_movimiento_caja_v1: {
        Args: {
          p_categoria_id: number
          p_descripcion: string
          p_monto: number
          p_pin?: string
          p_supervisor_id?: string
          p_turno_caja_id: number
        }
        Returns: Json
      }
      registrar_pago_orden_v1:
        | {
            Args: {
              p_order_id: number
              p_pagos: Json
              p_turno_caja_id?: number
            }
            Returns: Json
          }
        | {
            Args: {
              p_cerrar_orden: boolean
              p_order_id: number
              p_pagos: Json
              p_turno_caja_id: number
            }
            Returns: Json
          }
      registrar_ubicacion_repartidor_v1: {
        Args: {
          p_latitud: number
          p_longitud: number
          p_order_id?: number
          p_precision?: number
          p_velocidad?: number
        }
        Returns: Json
      }
      reportar_error_impresion_v1: {
        Args: { p_error: string; p_ticket_id: number; p_transporte?: string }
        Returns: Json
      }
      resolver_mesa_por_token_qr: {
        Args: { p_token_qr: string }
        Returns: Json
      }
      responder_calificacion_v1: {
        Args: {
          p_calificacion_id: number
          p_respuesta?: string
          p_visible_publico?: boolean
        }
        Returns: Json
      }
      reversar_inventario_cancelacion_v1: {
        Args: { p_order_id: number }
        Returns: Json
      }
      revocar_sesiones_usuario_v1: {
        Args: { p_usuario_id: string }
        Returns: Json
      }
      rotar_token_qr_mesa_v1: { Args: { p_mesa_id: number }; Returns: Json }
      separar_mesa_v1: { Args: { p_mesa_id: number }; Returns: Json }
      store_is_open: { Args: { p_now?: string }; Returns: boolean }
      unir_mesas_v1: {
        Args: { p_mesa_principal_id: number; p_mesa_secundaria_id: number }
        Returns: Json
      }
      validar_cupon_v1: {
        Args: {
          p_cliente_id?: number
          p_codigo: string
          p_costo_envio?: number
          p_subtotal?: number
          p_tipo_servicio_id?: number
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const
