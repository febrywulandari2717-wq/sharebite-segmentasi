<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;
use RuntimeException;

class AdminUserSeeder extends Seeder
{
    public function run(): void
    {
        $email = env('ADMIN_EMAIL');
        $password = env('ADMIN_PASSWORD');

        if (empty($email) || empty($password)) {
            throw new RuntimeException(
                'ADMIN_EMAIL dan ADMIN_PASSWORD wajib diisi sebelum menjalankan seeder admin.'
            );
        }

        User::firstOrCreate(
            ['email' => $email],
            [
                'name' => 'Admin ShareBite',
                'password_hash' => Hash::make($password),
                'role' => 'admin',
                'is_active' => true,
            ]
        );
    }
}