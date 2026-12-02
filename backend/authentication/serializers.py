import logging
from urllib.parse import quote

import requests
from django.conf import settings
from rest_framework import serializers

from .models import CustomUser

logger = logging.getLogger(__name__)


class ProfileSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source='username', read_only=True)
    avatar_url = serializers.SerializerMethodField()

    def get_avatar_url(self, user) -> str | None:
        # shortcut: preview a sample avatar in development until an API key is available.
        if settings.DEBUG:
            return 'https://www.yalemoji.com/assets/default-avatar.png?v=2'

        if not settings.YALEMOJI_API_KEY:
            return None

        try:
            response = requests.get(
                f'https://www.yalemoji.com/api/v1/users/{quote(user.username, safe="")}/avatar',
                headers={'Authorization': f'Bearer {settings.YALEMOJI_API_KEY}'},
                timeout=3,
            )
            if response.status_code == 404:
                return None
            response.raise_for_status()
            data = response.json()
            url = serializers.URLField().run_validation(data.get('png_url'))
            if not url.startswith('https://'):
                raise ValueError('Avatar URL must use HTTPS')
            return url
        except (requests.RequestException, ValueError, AttributeError, serializers.ValidationError):
            logger.warning('Yalemoji avatar lookup failed; using initials')
            return None

    class Meta:
        model = CustomUser
        fields = [
            'id',
            'email',
            'first_name',
            'last_name',
            'avatar_url',
            'class_year',
            'intended_language_code',
            'language_requirement',
        ]
        read_only_fields = ['id', 'email', 'first_name', 'last_name']
