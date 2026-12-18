<?php

return [
    'jwt' => [
        'private_key_path' => env('JWT_PRIVATE_KEY_PATH', '../../keys/jwt_private.pem'),
        'public_key_path' => env('JWT_PUBLIC_KEY_PATH', '../../keys/jwt_public.pem'),
        'issuer' => env('JWT_ISSUER', 'sharebite-identity'),
        'audience' => env('JWT_AUDIENCE', 'sharebite-api'),
        'access_ttl' => (int) env('JWT_ACCESS_TTL', 900),
        'refresh_ttl' => (int) env('JWT_REFRESH_TTL', 604800),
    ],
    'service_keys' => [
    // Request -> Donation
    'request_to_donation' => env('REQUEST_TO_DONATION_KEY', ''),

    // Food -> Donation
    'food_to_donation' => env('FOOD_TO_DONATION_KEY', ''),

    // Donation -> Request
    'donation_to_request' => env('DONATION_TO_REQUEST_KEY', ''),
    ],
    'request_service_url' => env('REQUEST_SERVICE_URL', 'http://127.0.0.1:5002'),
];
