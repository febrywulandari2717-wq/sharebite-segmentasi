<?php

namespace App\Http\Middleware;

use App\Support\ApiErrors;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Memvalidasi X-Service-Key berdasarkan identitas layanan pengirim.
 * Perbandingan kunci menggunakan hash_equals (constant-time).
 */
class ServiceKeyMiddleware
{
    public function handle(
        Request $request,
        Closure $next,
        string ...$allowedCallers
    ): Response {
        $given = (string) $request->header('X-Service-Key', '');

        if ($given === '' || empty($allowedCallers)) {
            return ApiErrors::response(
                'UNAUTHENTICATED',
                'X-Service-Key tidak valid.',
                401
            );
        }

        foreach ($allowedCallers as $caller) {
            $expected = (string) config(
                "sharebite.service_keys.{$caller}",
                ''
            );

            if ($expected !== '' && hash_equals($expected, $given)) {
                return $next($request);
            }
        }

        return ApiErrors::response(
            'UNAUTHENTICATED',
            'X-Service-Key tidak valid.',
            401
        );
    }
}