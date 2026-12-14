import { PLATFORM_ID, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { AuthService } from '@auth/data-access/auth.services';
import { CATEGORY_COLS, CategoriesApi } from '@core/api/categories.api';
import { CategoriesService } from './categories.service';
import { LoggerService } from './logger.service';
import { ProductsService } from './products.service';
import { SupabaseStorageService } from './supabase-storage.service';
import { ToastService } from './toast.service';
import { SupabaseService } from '@shared/data-access/supabase.service';

describe('CategoriesApi & CategoriesService (F0-M3b & 2C-1 safety)', () => {
  it('CategoriesApi.getAll() no debe embeber productos(count) para evitar 42501 en anon', async () => {
    const orderSecondSpy = jasmine.createSpy('order2').and.resolveTo({ data: [], error: null });
    const orderFirstSpy = jasmine.createSpy('order1').and.returnValue({ order: orderSecondSpy });
    const selectSpy = jasmine.createSpy('select').and.returnValue({ order: orderFirstSpy });
    const fromSpy = jasmine.createSpy('from').and.returnValue({ select: selectSpy });

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        CategoriesApi,
        { provide: SupabaseService, useValue: { client: { from: fromSpy } } },
      ],
    });

    const api = TestBed.inject(CategoriesApi);
    await api.getAll();

    expect(fromSpy).toHaveBeenCalledWith('categorias');
    expect(selectSpy).toHaveBeenCalledWith(CATEGORY_COLS);
    const selectedArg = selectSpy.calls.mostRecent().args[0] as string;
    expect(selectedArg).not.toContain('productos(');
  });

  it('CategoriesApi.getAllAdmin() usa productos(id) compatible con SELECT por columna para personal activo', async () => {
    const orderSecondSpy = jasmine.createSpy('order2').and.resolveTo({ data: [], error: null });
    const orderFirstSpy = jasmine.createSpy('order1').and.returnValue({ order: orderSecondSpy });
    const selectSpy = jasmine.createSpy('select').and.returnValue({ order: orderFirstSpy });
    const fromSpy = jasmine.createSpy('from').and.returnValue({ select: selectSpy });

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        CategoriesApi,
        { provide: SupabaseService, useValue: { client: { from: fromSpy } } },
      ],
    });

    const api = TestBed.inject(CategoriesApi);
    await api.getAllAdmin();

    expect(fromSpy).toHaveBeenCalledWith('categorias');
    expect(selectSpy).toHaveBeenCalledWith(`${CATEGORY_COLS}, productos(id)`);
  });

  it('CategoriesService usa getAll() para anon y cliente autenticado, y recarga con getAllAdmin() para staff activo', async () => {
    const getAllSpy = jasmine.createSpy('getAll').and.resolveTo({
      data: [{ id: 1, nombre: 'Parrilla', descripcion: null, visible: true, orden: 1 }],
      error: null,
    });
    const getAllAdminSpy = jasmine.createSpy('getAllAdmin').and.resolveTo({
      data: [{ id: 1, nombre: 'Parrilla', descripcion: null, visible: true, orden: 1, productos: [{ id: 101 }, { id: 102 }, { id: 103 }, { id: 104 }] }],
      error: null,
    });

    const isAuthenticated = signal<boolean | null>(false);
    const isActiveStaff = signal<boolean>(false);
    const user = signal<{ id: string } | null>(null);

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        CategoriesService,
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: CategoriesApi, useValue: { getAll: getAllSpy, getAllAdmin: getAllAdminSpy } },
        { provide: AuthService, useValue: { isAuthenticated, isActiveStaff, user } },
        { provide: SupabaseService, useValue: { client: { auth: { getSession: jasmine.createSpy().and.resolveTo({ data: { session: null } }) } } } },
        { provide: ProductsService, useValue: {} },
        { provide: ToastService, useValue: { showToast: jasmine.createSpy() } },
        { provide: SupabaseStorageService, useValue: {} },
        { provide: LoggerService, useValue: { error: jasmine.createSpy(), warn: jasmine.createSpy() } },
      ],
    });

    const service = TestBed.inject(CategoriesService);
    await new Promise((r) => setTimeout(r, 30));
    TestBed.tick();

    expect(getAllSpy).toHaveBeenCalledTimes(1);
    expect(getAllAdminSpy).not.toHaveBeenCalled();
    expect(service.categories()[0].products_count).toBe(0);

    // Cliente autenticado (no staff) sigue usando getAll()
    user.set({ id: 'cliente-1' });
    isAuthenticated.set(true);
    isActiveStaff.set(false);
    TestBed.tick();
    await new Promise((r) => setTimeout(r, 30));
    TestBed.tick();

    expect(getAllSpy).toHaveBeenCalledTimes(2);
    expect(getAllAdminSpy).not.toHaveBeenCalled();

    // Staff activo usa getAllAdmin() con conteo por productos(id)
    user.set({ id: 'staff-1' });
    isActiveStaff.set(true);
    TestBed.tick();
    await new Promise((r) => setTimeout(r, 30));
    TestBed.tick();

    expect(getAllAdminSpy).toHaveBeenCalledTimes(1);
    expect(service.categories()[0].products_count).toBe(4);
  });

  it('CategoriesService tolera mocks parciales de AuthService sin lanzar excepción', async () => {
    const getAllSpy = jasmine.createSpy('getAll').and.resolveTo({
      data: [{ id: 2, nombre: 'Bebidas', descripcion: null, visible: true, orden: 2 }],
      error: null,
    });
    const getAllAdminSpy = jasmine.createSpy('getAllAdmin');

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        CategoriesService,
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: CategoriesApi, useValue: { getAll: getAllSpy, getAllAdmin: getAllAdminSpy } },
        { provide: AuthService, useValue: {} },
        { provide: SupabaseService, useValue: { client: {} } },
        { provide: ProductsService, useValue: {} },
        { provide: ToastService, useValue: { showToast: jasmine.createSpy() } },
        { provide: SupabaseStorageService, useValue: {} },
        { provide: LoggerService, useValue: { error: jasmine.createSpy(), warn: jasmine.createSpy() } },
      ],
    });

    const service = TestBed.inject(CategoriesService);
    await new Promise((r) => setTimeout(r, 30));
    TestBed.tick();

    expect(getAllSpy).toHaveBeenCalled();
    expect(getAllAdminSpy).not.toHaveBeenCalled();
    expect(service.categories().length).toBe(1);
  });
});
