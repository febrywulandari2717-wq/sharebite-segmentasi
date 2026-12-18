<?php

namespace App\Providers;

use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        //
    }

    public function boot(): void
    {
        // Di production, seluruh kunci antar-service wajib diisi.
        $serviceKeys = [
            config('sharebite.service_keys.request_to_donation'),
            config('sharebite.service_keys.food_to_donation'),
            config('sharebite.service_keys.donation_to_request'),
        ];

        if ($this->app->environment('production')
            && collect($serviceKeys)->contains(
                fn ($key) => !is_string($key) || $key === ''
            )) {
            throw new \RuntimeException(
                'REQUEST_TO_DONATION_KEY / FOOD_TO_DONATION_KEY / DONATION_TO_REQUEST_KEY belum diisi. Jalankan: node scripts/init-env.js'
            );
        }

        // Batasi percobaan login: 10x per 15 menit untuk kombinasi IP + email.
        // LOGIN_RATE_LIMIT hanya boleh dinaikkan sementara saat eksperimen ketahanan.
        RateLimiter::for('login', function (Request $request) {
            $key = $request->ip().'|'.strtolower((string) $request->input('email'));

            return Limit::perMinutes(15, max(1, (int) env('LOGIN_RATE_LIMIT', 10)))->by($key);
        });
    }
}
